use std::collections::{HashMap, HashSet};

use oxc_ast::AstBuilder;
use oxc_ast::ast::{
    ArrowFunctionExpression, CallExpression, Expression, Function, ObjectPropertyKind, Program,
};
use oxc_ast_visit::{Visit, VisitMut, walk, walk_mut};
use oxc_semantic::Scoping;
use oxc_span::{GetSpan, Span};
use oxc_syntax::scope::ScopeFlags;
use oxc_syntax::symbol::SymbolId;

use crate::ast::{call_expression, identifier_name, member_property, object_expression};
use crate::autoworkletization_config::{Argument, Autoworkletization, Chain};
use crate::directives::add_worklet_directives_to_function_body;
use crate::referenced_worklets::{Definitions, Property, Shape};

#[derive(Clone, Copy)]
struct Kinds {
    function: bool,
    object: bool,
}

const FUNCTION: Kinds = Kinds {
    function: true,
    object: false,
};

pub fn add_directives_to_known_callbacks<'a>(
    program: &mut Program<'a>,
    config: &Autoworkletization,
    scoping: &Scoping,
    builder: AstBuilder<'a>,
) -> Option<String> {
    let mut definitions = Definitions {
        scoping,
        hand_written: HashSet::new(),
        function_declarations: HashMap::new(),
        declarators: HashMap::new(),
        assignments: HashMap::new(),
    };
    definitions.visit_program(program);

    let mut callbacks = Callbacks {
        config,
        definitions: &definitions,
        sites: HashSet::new(),
        optional_calls: HashSet::new(),
        error: None,
    };
    callbacks.visit_program(program);

    DirectiveInjector {
        sites: callbacks.sites,
        builder,
    }
    .visit_program(program);

    callbacks.error
}

fn effective_callee<'e, 'a>(callee: &'e Expression<'a>) -> &'e Expression<'a> {
    match callee {
        Expression::SequenceExpression(seq) => seq.expressions.last().unwrap_or(callee),
        other => other,
    }
}

fn callee_name<'a>(callee: &Expression<'a>) -> Option<&'a str> {
    if let Some(name) = identifier_name(callee) {
        return Some(name);
    }
    match callee {
        Expression::ChainExpression(chain) => chain
            .expression
            .as_member_expression()
            .and_then(|member| member.static_property_name()),
        other => member_property(other).map(|(_, name)| name),
    }
}

struct Callbacks<'d, 's> {
    config: &'d Autoworkletization,
    definitions: &'d Definitions<'s>,
    sites: HashSet<Span>,
    optional_calls: HashSet<Span>,
    error: Option<String>,
}

impl<'d, 's> Callbacks<'d, 's> {
    fn collect(&mut self, shape: &Shape, kinds: Kinds, follow_bindings: bool) {
        self.collect_inner(shape, kinds, follow_bindings, &mut HashSet::new());
    }

    fn collect_inner(
        &mut self,
        shape: &Shape,
        kinds: Kinds,
        follow_bindings: bool,
        seen: &mut HashSet<SymbolId>,
    ) {
        match shape {
            Shape::Function(span) if kinds.function => {
                self.sites.insert(*span);
            }
            Shape::Object(properties) if kinds.object => {
                for property in properties {
                    match property {
                        Property::Method(span) => {
                            self.sites.insert(*span);
                        }
                        Property::Value(value) => self.collect_inner(value, FUNCTION, true, seen),
                        Property::Unsupported(kind) => {
                            self.error.get_or_insert_with(|| {
                                format!(
                                    "'{kind}' as to-be workletized argument is not \
                                     supported for object hooks."
                                )
                            });
                        }
                    }
                }
            }
            Shape::Alias(sid) if follow_bindings => self.collect_binding(*sid, kinds, seen),
            _ => {}
        }
    }

    fn collect_config_properties(
        &mut self,
        call: &CallExpression<'_>,
        index: usize,
        keys: Option<&[String]>,
    ) {
        let Some(config) = call
            .arguments
            .get(index)
            .and_then(|arg| arg.as_expression())
            .and_then(object_expression)
        else {
            return;
        };
        for property in &config.properties {
            let ObjectPropertyKind::ObjectProperty(property) = property else {
                continue;
            };
            if property.computed || property.kind.is_accessor() {
                continue;
            }
            let Some(key) = property.key.static_name() else {
                continue;
            };
            if keys.is_some_and(|keys| !keys.iter().any(|name| *name == key)) {
                continue;
            }
            if property.method {
                self.sites.insert(property.value.span());
            } else if let Some(shape) = self.definitions.describe(&property.value) {
                self.collect(&shape, FUNCTION, true);
            }
        }
    }

    fn collect_binding(&mut self, sid: SymbolId, kinds: Kinds, seen: &mut HashSet<SymbolId>) {
        if !seen.insert(sid) || self.definitions.hand_written.contains(&sid) {
            return;
        }
        if kinds.function
            && let Some(span) = self.definitions.function_declarations.get(&sid)
        {
            self.sites.insert(*span);
            return;
        }
        if self.definitions.is_rebound(sid) {
            let last = self
                .definitions
                .assignments
                .get(&sid)
                .and_then(|shapes| shapes.iter().rev().find(|shape| has_shape(shape, kinds)));
            if let Some(shape) = last {
                self.collect_inner(shape, kinds, false, seen);
            }
        } else if let Some(init) = self.definitions.declarators.get(&sid) {
            self.collect_inner(init, kinds, true, seen);
        }
    }
}

fn has_shape(shape: &Shape, kinds: Kinds) -> bool {
    match shape {
        Shape::Function(_) => kinds.function,
        Shape::Object(_) => kinds.object,
        Shape::Alias(_) => false,
    }
}

impl<'a, 'd, 's> Visit<'a> for Callbacks<'d, 's> {
    fn visit_chain_expression(&mut self, chain: &oxc_ast::ast::ChainExpression<'a>) {
        match &chain.expression {
            oxc_ast::ast::ChainElement::CallExpression(call) => {
                if mark_optional_calls(&call.callee, &mut self.optional_calls) || call.optional {
                    self.optional_calls.insert(call.span);
                }
            }
            element => {
                if let Some(member) = element.as_member_expression() {
                    mark_optional_calls(member.object(), &mut self.optional_calls);
                }
            }
        }
        walk::walk_chain_expression(self, chain);
    }

    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        walk::walk_call_expression(self, call);

        if self.optional_calls.contains(&call.span) {
            return;
        }
        let callee = effective_callee(&call.callee);
        let arguments = |index: usize| {
            call.arguments
                .get(index)
                .and_then(|arg| arg.as_expression())
                .and_then(|expr| self.definitions.describe(expr))
        };

        let config = self.config;
        let rules = callee_name(callee)
            .and_then(|name| config.functions.get(name))
            .map_or(&[][..], Vec::as_slice);
        for (index, argument) in rules {
            match argument {
                Argument::Value { function, object } => {
                    if let Some(shape) = arguments(*index) {
                        let kinds = Kinds {
                            function: *function,
                            object: *object,
                        };
                        self.collect(&shape, kinds, true);
                    }
                }
                Argument::Keys(keys) => self.collect_config_properties(call, *index, Some(keys)),
                Argument::AllKeys => self.collect_config_properties(call, *index, None),
            }
        }
        if is_chain_callback(callee, &config.chains) {
            for shape in (0..call.arguments.len()).filter_map(arguments) {
                self.collect(&shape, FUNCTION, true);
            }
        }
    }
}

fn is_chain_callback(callee: &Expression<'_>, chains: &[Chain]) -> bool {
    let Some((object, method)) = member_property(callee) else {
        return false;
    };
    chains
        .iter()
        .any(|chain| chain.callbacks.contains(method) && starts_with_root(object, &chain.roots))
}

fn starts_with_root(expr: &Expression<'_>, roots: &HashSet<String>) -> bool {
    let mut current = expr;
    loop {
        let target = match current {
            Expression::CallExpression(call) => &call.callee,
            Expression::NewExpression(new_expr) => &new_expr.callee,
            other => other,
        };
        if dotted_name(target).is_some_and(|name| roots.contains(&name)) {
            return true;
        }
        let Some(member) =
            call_expression(current).and_then(|call| call.callee.as_member_expression())
        else {
            return false;
        };
        current = member.object();
    }
}

fn dotted_name(expr: &Expression<'_>) -> Option<String> {
    if let Some(name) = identifier_name(expr) {
        return Some(name.to_string());
    }
    let Expression::StaticMemberExpression(member) = expr else {
        return None;
    };
    let object = dotted_name(&member.object)?;
    Some(format!("{object}.{}", member.property.name))
}

fn mark_optional_calls(expr: &Expression<'_>, out: &mut HashSet<Span>) -> bool {
    match expr {
        Expression::CallExpression(call) => {
            let optional = mark_optional_calls(&call.callee, out) || call.optional;
            if optional {
                out.insert(call.span);
            }
            optional
        }
        expr => expr
            .as_member_expression()
            .is_some_and(|member| mark_optional_calls(member.object(), out) || member.optional()),
    }
}

struct DirectiveInjector<'a> {
    sites: HashSet<Span>,
    builder: AstBuilder<'a>,
}

impl<'a> VisitMut<'a> for DirectiveInjector<'a> {
    fn visit_function(&mut self, func: &mut Function<'a>, flags: ScopeFlags) {
        if self.sites.contains(&func.span)
            && let Some(body) = func.body.as_mut()
        {
            add_worklet_directives_to_function_body(body, self.builder);
        }
        walk_mut::walk_function(self, func, flags);
    }

    fn visit_arrow_function_expression(&mut self, arrow: &mut ArrowFunctionExpression<'a>) {
        if self.sites.contains(&arrow.span) {
            add_worklet_directives_to_function_body(&mut arrow.body, self.builder);
        }
        walk_mut::walk_arrow_function_expression(self, arrow);
    }
}
