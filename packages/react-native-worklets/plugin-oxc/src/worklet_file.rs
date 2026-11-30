use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

use oxc_allocator::TakeIn;
use oxc_ast::AstBuilder;
use oxc_ast::NONE;
use oxc_ast::ast::{Expression, Statement, VariableDeclarationKind};
use oxc_span::SPAN;

use crate::ast::identifier_binding_pattern;
use crate::factory_expression::build_member_assign;
use crate::imports::create_import_path;

pub const WORKLET_MODULE_DIRECTIVE: &str = "worklet-module";

pub const INLINE_MODULE_SPECIFIER_PREFIX: &str = "metro:inline;base64,";
const WORKLET_MODULE_ID_BINDING: &str = "__workletModuleId";
const GENERATED_WORKLETS_DIR: &str = ".worklets";
const SOURCE_MAP_COMMENT_PREFIX: &str = "//# workletSourceMap=";

pub struct RebaseTarget<'b> {
    pub filename: &'b str,
    pub worklets_package_dir: Option<&'b str>,
    pub emit_source_map: bool,
}

pub fn generate_worklet_module_specifier<'a>(
    builder: AstBuilder<'a>,
    factory: Expression<'a>,
    imports: &[crate::types::ImportInfo],
    closure_variables: &[String],
    react_name: &str,
    source_text: &'a str,
) -> (String, String) {
    let code = build_worklet_module(
        builder,
        factory,
        imports,
        closure_variables,
        react_name,
        None,
        source_text,
    );
    let specifier = format!(
        "{INLINE_MODULE_SPECIFIER_PREFIX}{}",
        base64_encode(code.as_bytes())
    );
    (specifier, code)
}

pub fn generate_worklet_file<'a>(
    builder: AstBuilder<'a>,
    factory: Expression<'a>,
    imports: &[crate::types::ImportInfo],
    closure_variables: &[String],
    react_name: &str,
    worklet_hash: u64,
    rebase: RebaseTarget<'_>,
    source_text: &'a str,
) -> Result<(String, String), String> {
    let code = build_worklet_module(
        builder,
        factory,
        imports,
        closure_variables,
        react_name,
        Some(&rebase),
        source_text,
    );
    let file_path = format!("react-native-worklets/{GENERATED_WORKLETS_DIR}/{worklet_hash}.js");
    if let Some(package_dir) = rebase.worklets_package_dir {
        write_worklet_file(package_dir, &file_path, &code)?;
    }
    Ok((file_path, code))
}

fn build_worklet_module<'a>(
    builder: AstBuilder<'a>,
    mut factory: Expression<'a>,
    imports: &[crate::types::ImportInfo],
    closure_variables: &[String],
    react_name: &str,
    rebase: Option<&RebaseTarget<'_>>,
    source_text: &'a str,
) -> String {
    use oxc_ast::ast::ExportDefaultDeclarationKind;

    let mut module_id_binding = WORKLET_MODULE_ID_BINDING.to_string();
    while module_id_binding == react_name
        || closure_variables
            .iter()
            .any(|name| *name == module_id_binding)
        || imports.iter().any(|info| info.local == module_id_binding)
    {
        module_id_binding = format!("_{module_id_binding}");
    }

    let mut body = builder.vec_with_capacity(imports.len() + 3);
    for info in imports {
        let mut info = info.clone();
        if let Some(target) = rebase
            && info.source.starts_with('.')
            && let Some(rebased) =
                create_import_path(target.filename, &info.source, target.worklets_package_dir)
        {
            info.source = rebased;
        }
        body.push(build_import_declaration(builder, &info));
    }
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
        let has_closure = !function.params.items.is_empty();
        let statements = &mut function.body.as_mut().unwrap().statements;
        if !has_closure {
            let Some(Statement::ReturnStatement(mut returned)) = statements.pop() else {
                unreachable!("a worklet factory must return its worklet");
            };
            body.extend(statements.take_in(builder));
            body.push(record_module_id);
            factory = returned.argument.take().unwrap();
        } else {
            let return_index = statements.len() - 1;
            statements.insert(return_index, record_module_id);
        }
    }
    let export =
        builder.alloc_export_default_declaration(SPAN, ExportDefaultDeclarationKind::from(factory));
    body.push(Statement::ExportDefaultDeclaration(export));

    let directive_str = builder.str(WORKLET_MODULE_DIRECTIVE);
    let directive = builder.directive(
        SPAN,
        builder.string_literal(SPAN, directive_str, None),
        directive_str,
    );

    let program = builder.program(
        SPAN,
        oxc_span::SourceType::mjs(),
        source_text,
        builder.vec(),
        None,
        builder.vec1(directive),
        body,
    );
    let printed = oxc_codegen::Codegen::new()
        .with_options(oxc_codegen::CodegenOptions {
            source_map_path: rebase
                .filter(|target| target.emit_source_map)
                .map(|target| std::path::PathBuf::from(target.filename)),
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
    code
}

fn write_worklet_file(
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

const BASE64_ALPHABET: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn base64_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(BASE64_ALPHABET[(triple >> 18) as usize & 63] as char);
        out.push(BASE64_ALPHABET[(triple >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            BASE64_ALPHABET[(triple >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            BASE64_ALPHABET[triple as usize & 63] as char
        } else {
            '='
        });
    }
    out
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
    fn encodes_like_the_standard_alphabet_with_padding() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"f"), "Zg==");
        assert_eq!(base64_encode(b"fo"), "Zm8=");
        assert_eq!(base64_encode(b"foo"), "Zm9v");
        assert_eq!(
            base64_encode(b"export default 1"),
            "ZXhwb3J0IGRlZmF1bHQgMQ=="
        );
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
