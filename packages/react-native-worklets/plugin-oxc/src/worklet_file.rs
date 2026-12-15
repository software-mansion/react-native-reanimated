use oxc_allocator::TakeIn;
use oxc_ast::AstBuilder;
use oxc_ast::NONE;
use oxc_ast::ast::{Argument, CallExpression, Expression, Program, Statement};
use oxc_ast_visit::{Visit, walk};
use oxc_semantic::{Scoping, SemanticBuilder};
use oxc_span::SPAN;

use crate::factory_expression::build_member_assign;
use crate::types::MODULE_SCOPE_RESERVED_NAMES;

pub const WORKLET_MODULE_DIRECTIVE: &str = "worklet-module";

pub const INLINE_MODULE_SPECIFIER_PREFIX: &str = "metro:inline;base64,";
const SOURCE_MAP_COMMENT_PREFIX: &str = "//# workletSourceMap=";

pub fn generate_worklet_module<'a>(
    builder: AstBuilder<'a>,
    mut factory: Expression<'a>,
    imports: &[crate::types::ImportInfo],
    filename: &str,
    state: &crate::types::State<'a>,
    react_name: &str,
    captures: &[String],
) -> String {
    use oxc_ast::ast::ExportDefaultDeclarationKind;

    let mut body = builder.vec_with_capacity(imports.len() + 3);
    for info in imports {
        body.push(build_import_declaration(builder, info));
    }
    let mut directives = builder.vec();
    let directive = builder.str(WORKLET_MODULE_DIRECTIVE);
    directives.push(builder.directive(
        SPAN,
        builder.string_literal(SPAN, directive, None),
        directive,
    ));
    let emit_source_map = !state.opts.disable_source_maps.unwrap_or(false)
        && !crate::version::is_release(state.opts.env_name.as_deref());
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

    let mut program = builder.program(
        SPAN,
        oxc_span::SourceType::mjs(),
        state.source_text,
        builder.vec(),
        None,
        directives,
        body,
    );
    let needs_rename = state.has_require_binding
        || imports
            .iter()
            .map(|info| info.local.as_str())
            .chain(captures.iter().map(String::as_str))
            .any(|name| MODULE_SCOPE_RESERVED_NAMES.contains(&name));
    let mut scoping = needs_rename.then(|| resolve_module_bindings(builder, &program));
    let record_module_id = build_member_assign(
        builder,
        react_name,
        "__workletHash",
        Expression::from(builder.member_expression_static(
            SPAN,
            builder.expression_identifier(SPAN, "module"),
            builder.identifier_name(SPAN, "id"),
            false,
        )),
    );
    let statements = if let Some(Statement::ExportDefaultDeclaration(export)) =
        program.body.last_mut()
        && let ExportDefaultDeclarationKind::FunctionExpression(factory) = &mut export.declaration
    {
        if let Some(scoping) = &mut scoping {
            rename_reserved_bindings(builder, scoping, factory.scope_id.get().unwrap());
        }
        &mut factory.body.as_mut().unwrap().statements
    } else {
        &mut program.body
    };
    let last = statements.len() - 1;
    statements.insert(last, record_module_id);
    let printed = oxc_codegen::Codegen::new()
        .with_scoping(scoping)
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

    code
}

pub fn resolve_module_bindings<'a>(builder: AstBuilder<'a>, program: &Program<'a>) -> Scoping {
    let mut scoping = SemanticBuilder::new()
        .build(program)
        .semantic
        .into_scoping();
    if scoping.symbol_names().any(|name| name == "require") {
        LoaderCalls {
            builder,
            scoping: &mut scoping,
        }
        .visit_program(program);
    }
    let root = scoping.root_scope_id();
    rename_reserved_bindings(builder, &mut scoping, root);
    scoping
}

fn rename_reserved_bindings(
    builder: AstBuilder<'_>,
    scoping: &mut Scoping,
    scope: oxc_syntax::scope::ScopeId,
) {
    for name in MODULE_SCOPE_RESERVED_NAMES {
        rename_binding(builder, scoping, scope, name);
    }
}

struct LoaderCalls<'a, 's> {
    builder: AstBuilder<'a>,
    scoping: &'s mut Scoping,
}

impl<'a> Visit<'a> for LoaderCalls<'a, '_> {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        if let Expression::Identifier(callee) = &call.callee
            && callee.name == "require"
            && let [Argument::StringLiteral(request)] = call.arguments.as_slice()
            && request.span == SPAN
            && request.value.starts_with(INLINE_MODULE_SPECIFIER_PREFIX)
            && let Some(id) = callee.reference_id.take()
        {
            let mut scope = Some(self.scoping.get_reference(id).scope_id());
            while let Some(current) = scope {
                rename_binding(self.builder, self.scoping, current, "require");
                scope = self.scoping.scope_parent_id(current);
            }
        }
        walk::walk_call_expression(self, call);
    }
}

fn rename_binding<'a>(
    builder: AstBuilder<'a>,
    scoping: &mut oxc_semantic::Scoping,
    scope: oxc_syntax::scope::ScopeId,
    name: &str,
) {
    let Some(symbol) = scoping.get_binding(scope, builder.ident(name)) else {
        return;
    };
    if scoping.symbol_name(symbol) != name {
        return;
    }
    let mut alias = format!("_{name}");
    while scoping.symbol_names().any(|existing| existing == alias)
        || scoping
            .root_unresolved_references()
            .contains_key(alias.as_str())
    {
        alias.insert(0, '_');
    }
    scoping.set_symbol_name(symbol, builder.ident(&alias));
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
