use oxc_allocator::Allocator;
use oxc_ast::AstBuilder;
use oxc_ast::NONE;
use oxc_ast::ast::{Argument, Expression, FormalParameters, FunctionBody};
use oxc_semantic::Scoping;
use oxc_span::{SPAN, Span};
use oxc_syntax::node::NodeId;
use oxc_syntax::reference::{Reference, ReferenceFlags, ReferenceId};
use oxc_syntax::scope::ScopeId;

use crate::closure::get_closure;
use crate::factory_expression::{
    build_closure_array, build_factory_expression, function_references_name,
};
use crate::imports::update_relative_requires;
use crate::naming::make_worklet_name;
use crate::naming::{worklet_hash, worklet_hash_key};
use crate::types::{ImportInfo, MODULE_SCOPE_RESERVED_NAMES, State};
use crate::worklet_file::{RebaseTarget, generate_worklet_file, generate_worklet_module_specifier};

pub struct WorkletInput<'a, 'b> {
    pub params: &'b FormalParameters<'a>,
    pub this_param: Option<Span>,
    pub body: &'b FunctionBody<'a>,
    pub is_async: bool,
    pub is_generator: bool,
    pub function_scope_id: ScopeId,
    pub self_name: Option<&'b str>,
    pub self_name_binds: bool,
    pub is_expression_body: bool,
}

impl<'a, 'b> WorkletInput<'a, 'b> {
    pub fn recursion_name(&self) -> Option<&'b str> {
        if self.self_name_binds {
            self.self_name
        } else {
            None
        }
    }
}

pub struct FactoryOutput<'a> {
    pub factory_call: Expression<'a>,
    pub react_name: String,
}

#[derive(Clone, Copy)]
pub struct FactoryContext<'a, 'b> {
    pub builder: AstBuilder<'a>,
    pub allocator: &'a Allocator,
    pub filename: &'b str,
}

pub fn make_worklet_factory<'a>(
    input: WorkletInput<'a, '_>,
    state: &mut State<'a>,
    scoping: &mut Scoping,
    ctx: FactoryContext<'a, '_>,
) -> FactoryOutput<'a> {
    let FactoryContext {
        builder,
        allocator,
        filename,
    } = ctx;
    let mut names = {
        let n = state.next_worklet_number();
        make_worklet_name(input.self_name, filename, n)
    };

    let closure = get_closure(&input, scoping, state, filename);

    while closure
        .imports
        .iter()
        .any(|import| import.local == names.factory_name)
    {
        names.factory_name.insert(0, '_');
    }

    let closure_free = closure.closure_variables.is_empty();
    while closure.closure_variables.contains(&names.react_name)
        || (closure_free && MODULE_SCOPE_RESERVED_NAMES.contains(&names.react_name.as_str()))
        || closure
            .imports
            .iter()
            .any(|import| import.local == names.react_name)
        || (input.recursion_name() != Some(names.react_name.as_str())
            && function_references_name(
                input.params,
                input.body,
                &names.react_name,
                scoping,
                input.function_scope_id,
            ))
    {
        names.react_name.insert(0, '_');
    }

    let hash = worklet_hash(&worklet_hash_key(
        filename,
        state.opts.hash_root.as_deref(),
        &raw_function_text(
            &input,
            &closure.closure_variables,
            &closure.imports,
            &state.source_text,
        ),
    ));
    state.changed = true;

    let mut factory_expr = build_factory_expression(
        builder,
        allocator,
        &names,
        &input,
        &closure.closure_variables,
        hash,
        state,
    );

    let call_scope = scoping
        .scope_parent_id(input.function_scope_id)
        .unwrap_or_else(|| scoping.root_scope_id());
    let bound_closure = bind_closure_references(scoping, call_scope, &closure.closure_variables);

    if state.opts.in_place == Some(true) {
        return FactoryOutput {
            factory_call: make_in_place_factory_call(builder, factory_expr, &bound_closure),
            react_name: names.react_name,
        };
    }

    let (specifier, module_content) = if state.opts.inline_modules == Some(true) {
        generate_worklet_module_specifier(
            builder,
            factory_expr,
            &closure.imports,
            &closure.closure_variables,
            &names.react_name,
            state.source_text,
        )
    } else {
        if let Expression::FunctionExpression(func) = &mut factory_expr
            && let Some(body) = func.body.as_mut()
        {
            update_relative_requires(
                body,
                filename,
                state.opts.worklets_package_dir.as_deref(),
                builder,
            );
        }
        match generate_worklet_file(
            builder,
            factory_expr,
            &closure.imports,
            &closure.closure_variables,
            &names.react_name,
            hash,
            RebaseTarget {
                filename,
                worklets_package_dir: state.opts.worklets_package_dir.as_deref(),
                emit_source_map: !state.opts.disable_source_maps.unwrap_or(false),
            },
            state.source_text,
        ) {
            Ok(generated) => generated,
            Err(message) => {
                if state.error.is_none() {
                    state.error = Some(message);
                }
                (String::new(), String::new())
            }
        }
    };

    let factory_call = make_worklet_factory_call(builder, &specifier, &bound_closure);
    state.emitted_files.push((specifier, module_content));

    FactoryOutput {
        factory_call,
        react_name: names.react_name,
    }
}

fn bind_closure_references(
    scoping: &mut Scoping,
    call_scope: ScopeId,
    closure_variables: &[String],
) -> Vec<(String, Option<ReferenceId>)> {
    closure_variables
        .iter()
        .map(|name| {
            let reference_id =
                scoping
                    .find_binding(call_scope, name.as_str().into())
                    .map(|symbol_id| {
                        let reference = Reference::new_with_symbol_id(
                            NodeId::DUMMY,
                            symbol_id,
                            call_scope,
                            ReferenceFlags::read(),
                        );
                        let reference_id = scoping.create_reference(reference);
                        scoping.add_resolved_reference(symbol_id, reference_id);
                        reference_id
                    });
            (name.clone(), reference_id)
        })
        .collect()
}

fn make_in_place_factory_call<'a>(
    builder: AstBuilder<'a>,
    factory_expr: Expression<'a>,
    closure: &[(String, Option<ReferenceId>)],
) -> Expression<'a> {
    let mut args = builder.vec_with_capacity(1);
    if !closure.is_empty() {
        args.push(Argument::from(build_closure_array(
            builder,
            closure.iter().map(|(name, id)| (name.as_str(), *id)),
        )));
    }
    builder.expression_call(SPAN, factory_expr, NONE, args, false)
}

fn make_worklet_factory_call<'a>(
    builder: AstBuilder<'a>,
    specifier: &str,
    closure: &[(String, Option<ReferenceId>)],
) -> Expression<'a> {
    let path_str = builder.str(specifier);
    let require_call = builder.expression_call(
        SPAN,
        builder.expression_identifier(SPAN, "require"),
        NONE,
        {
            let mut args = builder.vec_with_capacity(1);
            args.push(Argument::from(
                builder.expression_string_literal(SPAN, path_str, None),
            ));
            args
        },
        false,
    );
    let dot_default = Expression::from(builder.member_expression_static(
        SPAN,
        require_call,
        builder.identifier_name(SPAN, "default"),
        false,
    ));

    if closure.is_empty() {
        return dot_default;
    }

    let mut args = builder.vec_with_capacity(1);
    args.push(Argument::from(build_closure_array(
        builder,
        closure.iter().map(|(name, id)| (name.as_str(), *id)),
    )));
    builder.expression_call(SPAN, dot_default, NONE, args, false)
}

fn raw_function_text(
    input: &WorkletInput<'_, '_>,
    closure_variables: &[String],
    imports: &[ImportInfo],
    source_text: &str,
) -> String {
    let slice = |span: Span| {
        source_text
            .get(span.start as usize..span.end as usize)
            .unwrap_or_default()
    };
    let mut params: Vec<&str> = input
        .this_param
        .into_iter()
        .chain(input.params.items.iter().map(|param| param.span))
        .map(slice)
        .collect();
    if let Some(rest) = &input.params.rest {
        params.push(slice(rest.span));
    }
    let mut import_names: Vec<&str> = imports.iter().map(|import| import.local.as_str()).collect();
    import_names.sort_unstable_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    import_names.dedup();
    let imports = if import_names.is_empty() {
        String::new()
    } else {
        format!("{{{}}}", import_names.join(","))
    };
    format!(
        "{}[{}]{}{}{}({}){}{}",
        self_name_key(input),
        closure_variables.join(","),
        imports,
        if input.is_async { "async " } else { "" },
        if input.is_generator { "*" } else { "" },
        params.join(","),
        if input.is_expression_body { "=>" } else { "" },
        slice(input.body.span)
    )
}

fn self_name_key(input: &WorkletInput<'_, '_>) -> String {
    match input.self_name {
        Some(name) if input.self_name_binds => name.to_string(),
        Some(name) => format!(".{name}"),
        None => String::new(),
    }
}
