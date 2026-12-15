use oxc_allocator::TakeIn;
use oxc_ast::AstBuilder;
use oxc_ast::NONE;
use oxc_ast::ast::{Expression, Statement};
use oxc_span::SPAN;

use crate::ast::{const_decl, identifier_binding_pattern};
use crate::factory_expression::build_member_assign;
use crate::types::MODULE_SCOPE_RESERVED_NAMES;

pub const WORKLET_MODULE_DIRECTIVE: &str = "worklet-module";

pub const INLINE_MODULE_SPECIFIER_PREFIX: &str = "metro:inline;base64,";
const WORKLET_MODULE_ID_BINDING: &str = "__workletModuleId";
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
    inline: InlineModule<'_>,
) -> String {
    use oxc_ast::ast::ExportDefaultDeclarationKind;

    let mut body = builder.vec_with_capacity(imports.len() + 3);
    for info in imports {
        body.push(build_import_declaration(builder, info));
    }
    let mut directives = builder.vec();
    let react_name = inline.react_name;
    let module_id_binding = inline.fresh_name(WORKLET_MODULE_ID_BINDING, imports);
    let binding_atom = builder.ident(&module_id_binding);
    let module_id = const_decl(
        builder,
        identifier_binding_pattern(builder, &module_id_binding),
        Expression::from(builder.member_expression_static(
            SPAN,
            builder.expression_identifier(SPAN, "module"),
            builder.identifier_name(SPAN, "id"),
            false,
        )),
    );
    let record_module_id = build_member_assign(
        builder,
        react_name,
        "__workletHash",
        builder.expression_identifier(SPAN, binding_atom),
    );

    if let Expression::FunctionExpression(function) = &mut factory {
        let statements = &mut function.body.as_mut().unwrap().statements;
        let return_index = statements.len() - 1;
        statements.insert(return_index, record_module_id);
    }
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
    let scoping = rename_reserved_imports(builder, &program, imports);
    program.body.insert(imports.len(), module_id);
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

fn rename_reserved_imports<'a>(
    builder: AstBuilder<'a>,
    program: &oxc_ast::ast::Program<'a>,
    imports: &[crate::types::ImportInfo],
) -> Option<oxc_semantic::Scoping> {
    let mut reserved = imports
        .iter()
        .map(|info| info.local.as_str())
        .filter(|name| MODULE_SCOPE_RESERVED_NAMES.contains(name))
        .peekable();
    reserved.peek()?;
    let mut scoping = oxc_semantic::SemanticBuilder::new()
        .build(program)
        .semantic
        .into_scoping();
    for name in reserved {
        let symbol = scoping
            .get_root_binding(builder.ident(name))
            .expect("forwarded imports have module bindings");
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
    Some(scoping)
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
