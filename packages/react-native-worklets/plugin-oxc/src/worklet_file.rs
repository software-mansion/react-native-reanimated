use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

use oxc_allocator::TakeIn;
use oxc_ast::AstBuilder;
use oxc_ast::NONE;
use oxc_ast::ast::{Expression, Statement, VariableDeclarationKind};
use oxc_span::SPAN;

use crate::ast::{const_decl, identifier_binding_pattern};
use crate::factory_expression::build_member_assign;
use crate::imports::create_import_path;
use crate::types::MODULE_SCOPE_RESERVED_NAMES;

pub const WORKLET_MODULE_DIRECTIVE: &str = "worklet-module";

pub const INLINE_MODULE_SPECIFIER_PREFIX: &str = "metro:inline;base64,";
const WORKLET_MODULE_ID_BINDING: &str = "__workletModuleId";
const GENERATED_WORKLETS_DIR: &str = ".worklets";
const SOURCE_MAP_COMMENT_PREFIX: &str = "//# workletSourceMap=";

pub struct InlineModule<'b> {
    pub scoping: &'b oxc_semantic::Scoping,
    pub closure_variables: &'b [String],
    pub react_name: &'b str,
}

pub fn generate_worklet_module<'a>(
    builder: AstBuilder<'a>,
    mut factory: Expression<'a>,
    imports: &[crate::types::ImportInfo],
    filename: &str,
    state: &crate::types::State<'a>,
    inline: Option<InlineModule<'_>>,
) -> String {
    use oxc_ast::ast::ExportDefaultDeclarationKind;

    let mut body = builder.vec_with_capacity(imports.len() + 3);
    let mut aliases = builder.vec();
    for info in imports {
        let mut info = info.clone();
        if inline.is_none() && info.source.starts_with('.') {
            if matches!(info.shape, crate::types::ImportShape::Default) {
                continue;
            }
            if let Some(rebased) = create_import_path(
                filename,
                &info.source,
                state.opts.worklets_package_dir.as_deref(),
            ) {
                info.source = rebased;
            }
        }
        if let Some(inline) = &inline
            && MODULE_SCOPE_RESERVED_NAMES.contains(&info.local.as_str())
        {
            let alias = inline.fresh_name(&info.local, imports);
            aliases.push(const_decl(
                builder,
                identifier_binding_pattern(builder, &info.local),
                builder.expression_identifier(SPAN, builder.ident(&alias)),
            ));
            info.local = alias;
        }
        body.push(build_import_declaration(builder, &info));
    }
    let mut directives = builder.vec();
    let wrap_factory = !aliases.is_empty();
    if let Some(inline) = &inline {
        let react_name = inline.react_name;
        let module_id_binding = inline.fresh_name(WORKLET_MODULE_ID_BINDING, imports);
        let binding_atom = builder.ident(&module_id_binding);
        let read_module_id = builder.variable_declarator(
            SPAN,
            VariableDeclarationKind::Const,
            identifier_binding_pattern(builder, &module_id_binding),
            NONE,
            Some(Expression::from(builder.member_expression_static(
                SPAN,
                builder.expression_identifier(SPAN, "module"),
                builder.identifier_name(SPAN, "id"),
                false,
            ))),
            false,
        );
        body.push(Statement::VariableDeclaration(
            builder.alloc_variable_declaration(
                SPAN,
                VariableDeclarationKind::Const,
                builder.vec1(read_module_id),
                false,
            ),
        ));
        let record_module_id = build_member_assign(
            builder,
            react_name,
            "__moduleId",
            builder.expression_identifier(SPAN, binding_atom),
        );

        if let Expression::FunctionExpression(function) = &mut factory {
            let statements = &mut function.body.as_mut().unwrap().statements;
            for alias in aliases {
                statements.insert(0, alias);
            }
            let return_index = statements.len() - 1;
            statements.insert(return_index, record_module_id);
        }
        let directive = builder.str(WORKLET_MODULE_DIRECTIVE);
        directives.push(builder.directive(
            SPAN,
            builder.string_literal(SPAN, directive, None),
            directive,
        ));
    }
    let emit_source_map = !state.opts.disable_source_maps.unwrap_or(false)
        && (inline.is_none() || !crate::version::is_release(state.opts.env_name.as_deref()));
    if let Expression::FunctionExpression(function) = &mut factory
        && function.params.items.is_empty()
    {
        if wrap_factory {
            factory = builder.expression_call(SPAN, factory, NONE, builder.vec(), false);
        } else {
            let statements = &mut function.body.as_mut().unwrap().statements;
            let Some(Statement::ReturnStatement(mut returned)) = statements.pop() else {
                unreachable!("a worklet factory must return its worklet");
            };
            body.extend(statements.take_in(builder));
            factory = returned.argument.take().unwrap();
        }
    }
    let export =
        builder.alloc_export_default_declaration(SPAN, ExportDefaultDeclarationKind::from(factory));
    body.push(Statement::ExportDefaultDeclaration(export));

    let program = builder.program(
        SPAN,
        oxc_span::SourceType::mjs(),
        state.source_text,
        builder.vec(),
        None,
        directives,
        body,
    );
    let printed = oxc_codegen::Codegen::new()
        .with_options(oxc_codegen::CodegenOptions {
            source_map_path: emit_source_map.then(|| std::path::PathBuf::from(filename)),
            ..oxc_codegen::CodegenOptions::default()
        })
        .build(&program);

    let mut code = printed.code;
    if let Some(mut map) = printed.map {
        map.set_source_contents(vec![None]);
        let data_url = map.to_data_url();
        let encoded = data_url
            .split_once(',')
            .map_or(data_url.as_str(), |(_, encoded)| encoded);
        code.push_str(&format!("\n{SOURCE_MAP_COMMENT_PREFIX}{encoded}\n"));
    }

    if inline.is_none() && std::env::var("WORKLETS_WRITE_ORIGIN").is_ok() {
        return format!("// __workletOrigin: {filename}\n{code}");
    }
    code
}

impl InlineModule<'_> {
    fn fresh_name(&self, base: &str, imports: &[crate::types::ImportInfo]) -> String {
        let mut name = base.to_owned();
        while name == self.react_name
            || self.closure_variables.contains(&name)
            || imports.iter().any(|info| info.local == name)
            || self
                .scoping
                .root_unresolved_references()
                .contains_key(name.as_str())
        {
            name.insert(0, '_');
        }
        name
    }
}

fn build_import_declaration<'a>(
    builder: AstBuilder<'a>,
    info: &crate::types::ImportInfo,
) -> Statement<'a> {
    use crate::types::ImportShape;
    use oxc_ast::ast::{ImportDeclarationSpecifier, ImportOrExportKind, ModuleExportName};

    let local_atom = builder.ident(&info.local);
    let local_binding = builder.binding_identifier(SPAN, local_atom);
    let specifier = match &info.shape {
        ImportShape::Default => ImportDeclarationSpecifier::ImportDefaultSpecifier(
            builder.alloc_import_default_specifier(SPAN, local_binding),
        ),
        ImportShape::Namespace => ImportDeclarationSpecifier::ImportNamespaceSpecifier(
            builder.alloc_import_namespace_specifier(SPAN, local_binding),
        ),
        ImportShape::Named { imported } => {
            let imported_atom = builder.ident(imported);
            let imported_name =
                ModuleExportName::IdentifierName(builder.identifier_name(SPAN, imported_atom));
            ImportDeclarationSpecifier::ImportSpecifier(builder.alloc_import_specifier(
                SPAN,
                imported_name,
                local_binding,
                ImportOrExportKind::Value,
            ))
        }
    };
    let specifiers = builder.vec1(specifier);

    let source_str = builder.str(&info.source);
    let source = builder.string_literal(SPAN, source_str, None);
    let decl = builder.alloc_import_declaration(
        SPAN,
        Some(specifiers),
        source,
        None,
        NONE,
        ImportOrExportKind::Value,
    );
    Statement::ImportDeclaration(decl)
}

pub fn write_worklet_file(
    worklets_package_dir: &str,
    file_path: &str,
    content: &str,
) -> Result<(), String> {
    let dir = Path::new(worklets_package_dir).join(GENERATED_WORKLETS_DIR);
    std::fs::create_dir_all(&dir)
        .map_err(|error| format!("could not create {}: {error}", dir.display()))?;
    let name = file_path.rsplit('/').next().unwrap_or(file_path);
    let path = dir.join(name);
    write_file_atomically(&path, content)
        .map_err(|error| format!("could not write {}: {error}", path.display()))
}

fn write_file_atomically(path: &Path, content: &str) -> std::io::Result<()> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let mut temp_name = path.file_name().unwrap_or_default().to_os_string();
    temp_name.push(format!(
        ".{}.{}.tmp",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let temp_path = path.with_file_name(temp_name);
    if let Err(error) = std::fs::write(&temp_path, content) {
        let _ = std::fs::remove_file(&temp_path);
        return Err(error);
    }
    match std::fs::rename(&temp_path, path) {
        Ok(()) => Ok(()),
        Err(error) => {
            let _ = std::fs::remove_file(&temp_path);
            if is_same_file_after_failed_replace_on_windows(&error, path, content) {
                Ok(())
            } else {
                Err(error)
            }
        }
    }
}

fn is_same_file_after_failed_replace_on_windows(
    error: &std::io::Error,
    path: &Path,
    content: &str,
) -> bool {
    const ERROR_ACCESS_DENIED: i32 = 5;
    const ERROR_SHARING_VIOLATION: i32 = 32;
    cfg!(windows)
        && matches!(
            error.raw_os_error(),
            Some(ERROR_ACCESS_DENIED | ERROR_SHARING_VIOLATION)
        )
        && file_has_content(path, content)
}

fn file_has_content(path: &Path, content: &str) -> bool {
    std::fs::read(path).is_ok_and(|bytes| bytes == content.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_worklet_file_replaces_content_without_leftover_temp_files() {
        let package_dir =
            std::env::temp_dir().join(format!("worklets-oxc-write-test-{}", std::process::id()));
        let package_dir_str = package_dir.to_str().unwrap();

        write_worklet_file(package_dir_str, "123.js", "first").unwrap();
        write_worklet_file(package_dir_str, "123.js", "second").unwrap();

        let dir = package_dir.join(GENERATED_WORKLETS_DIR);
        let written = std::fs::read_to_string(dir.join("123.js")).unwrap();
        let entries: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        std::fs::remove_dir_all(&package_dir).unwrap();

        assert_eq!(written, "second");
        assert_eq!(entries, vec![std::ffi::OsString::from("123.js")]);
    }

    #[test]
    fn file_has_content_matches_only_identical_bytes() {
        let dir =
            std::env::temp_dir().join(format!("worklets-oxc-content-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("123.js");
        std::fs::write(&path, "same").unwrap();

        let same = file_has_content(&path, "same");
        let different = file_has_content(&path, "other");
        let missing = file_has_content(&dir.join("missing.js"), "same");
        std::fs::remove_dir_all(&dir).unwrap();

        assert!(same);
        assert!(!different);
        assert!(!missing);
    }
}
