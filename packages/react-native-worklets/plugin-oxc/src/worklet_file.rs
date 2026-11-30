use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

use oxc_allocator::TakeIn;
use oxc_ast::AstBuilder;
use oxc_ast::NONE;
use oxc_ast::ast::{Expression, Statement};
use oxc_span::SPAN;

use crate::imports::create_import_path;

const GENERATED_WORKLETS_DIR: &str = ".worklets";
const SOURCE_MAP_COMMENT_PREFIX: &str = "//# workletSourceMap=";

pub fn generate_worklet_file<'a>(
    builder: AstBuilder<'a>,
    mut factory: Expression<'a>,
    imports: &[crate::types::ImportInfo],
    filename: &str,
    source_text: &'a str,
    worklets_package_dir: Option<&str>,
    emit_source_map: bool,
) -> String {
    use oxc_ast::ast::ExportDefaultDeclarationKind;

    let mut body = builder.vec_with_capacity(imports.len() + 1);
    for info in imports {
        let is_rel = info.source.starts_with('.');
        if matches!(info.shape, crate::types::ImportShape::Default) && is_rel {
            continue;
        }
        let mut rebased = info.clone();
        if rebased.source.starts_with('.')
            && let Some(p) = create_import_path(filename, &rebased.source, worklets_package_dir)
        {
            rebased.source = p;
        }
        body.push(build_import_declaration(builder, &rebased));
    }
    if let Expression::FunctionExpression(function) = &mut factory
        && function.params.items.is_empty()
    {
        let statements = &mut function.body.as_mut().unwrap().statements;
        let Some(Statement::ReturnStatement(mut returned)) = statements.pop() else {
            unreachable!("a worklet factory must return its worklet");
        };
        body.extend(statements.take_in(builder));
        factory = returned.argument.take().unwrap();
    }
    let export =
        builder.alloc_export_default_declaration(SPAN, ExportDefaultDeclarationKind::from(factory));
    body.push(Statement::ExportDefaultDeclaration(export));

    let program = builder.program(
        SPAN,
        oxc_span::SourceType::mjs(),
        source_text,
        builder.vec(),
        None,
        builder.vec(),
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

    if std::env::var("WORKLETS_WRITE_ORIGIN").is_ok() {
        return format!("// __workletOrigin: {filename}\n{code}");
    }
    code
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
