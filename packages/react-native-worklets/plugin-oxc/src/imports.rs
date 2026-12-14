use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};

use oxc_ast::AstBuilder;

use oxc_allocator::Box;
use oxc_ast::ast::{
    Argument, ArrowFunctionExpression, Expression, FormalParameters, Function, FunctionBody,
    IdentifierReference, ImportExpression, StringLiteral,
};
use oxc_ast_visit::{
    Visit, VisitMut,
    walk::{self},
    walk_mut::{walk_call_expression, walk_function_body, walk_import_expression},
};
use oxc_semantic::Scoping;
use oxc_span::{SPAN, Span};
use oxc_syntax::scope::ScopeId;

pub fn collect_bound_require_spans<'a>(
    params: &FormalParameters<'a>,
    body: &FunctionBody<'a>,
    function_scope_id: ScopeId,
    scoping: &Scoping,
) -> HashSet<Span> {
    let mut collector = BoundRequireCollector {
        scoping,
        param_scopes: Vec::new(),
        spans: HashSet::new(),
    };
    collector.param_scopes.push((function_scope_id, body.span));
    collector.visit_formal_parameters(params);
    collector.param_scopes.pop();
    collector.visit_function_body(body);
    collector.spans
}

struct BoundRequireCollector<'s> {
    scoping: &'s Scoping,
    param_scopes: Vec<(ScopeId, Span)>,
    spans: HashSet<Span>,
}

impl<'a> BoundRequireCollector<'_> {
    fn is_require_bound(&self, ident: &IdentifierReference<'a>) -> bool {
        let mut current = ident
            .reference_id
            .get()
            .and_then(|id| self.scoping.get_reference(id).symbol_id());
        while let Some(symbol_id) = current {
            let decl_span = self.scoping.symbol_span(symbol_id);
            let symbol_scope = self.scoping.symbol_scope_id(symbol_id);
            if let Some((fn_scope_id, _)) =
                self.param_scopes.iter().find(|(fn_scope_id, body_span)| {
                    *fn_scope_id == symbol_scope && body_span.contains_inclusive(decl_span)
                })
            {
                current = self
                    .scoping
                    .scope_parent_id(*fn_scope_id)
                    .and_then(|parent| self.scoping.find_binding(parent, "require".into()));
            } else {
                return true;
            }
        }
        false
    }
}

impl<'a> Visit<'a> for BoundRequireCollector<'_> {
    fn visit_function(&mut self, func: &Function<'a>, flags: oxc_syntax::scope::ScopeFlags) {
        if let Some(body) = &func.body
            && let Some(scope_id) = func.scope_id.get()
        {
            if let Some(id) = &func.id {
                self.visit_binding_identifier(id);
            }
            self.param_scopes.push((scope_id, body.span));
            self.visit_formal_parameters(&func.params);
            self.param_scopes.pop();
            self.visit_function_body(body);
        } else {
            walk::walk_function(self, func, flags);
        }
    }

    fn visit_arrow_function_expression(&mut self, arrow: &ArrowFunctionExpression<'a>) {
        if let Some(scope_id) = arrow.scope_id.get() {
            self.param_scopes.push((scope_id, arrow.body.span));
            self.visit_formal_parameters(&arrow.params);
            self.param_scopes.pop();
            self.visit_function_body(&arrow.body);
        } else {
            walk::walk_arrow_function_expression(self, arrow);
        }
    }

    fn visit_identifier_reference(&mut self, ident: &IdentifierReference<'a>) {
        if ident.name == "require" && self.is_require_bound(ident) {
            self.spans.insert(ident.span);
        }
        walk::walk_identifier_reference(self, ident);
    }
}

pub fn update_relative_requires<'a>(
    body: &mut FunctionBody<'a>,
    filename: &str,
    worklets_package_dir: Option<&str>,
    bound_require_spans: &HashSet<Span>,
    builder: AstBuilder<'a>,
) {
    let mut visitor = RelativeRequireRewriter {
        filename,
        worklets_package_dir,
        bound_require_spans,
        builder,
    };
    walk_function_body(&mut visitor, body);
}

struct RelativeRequireRewriter<'a, 'b> {
    filename: &'b str,
    worklets_package_dir: Option<&'b str>,
    bound_require_spans: &'b HashSet<Span>,
    builder: AstBuilder<'a>,
}

impl<'a, 'b> RelativeRequireRewriter<'a, 'b> {
    fn rebase(&self, literal: &mut Box<'a, StringLiteral<'a>>) {
        let value = literal.value.as_str();
        if !value.starts_with('.') {
            return;
        }
        let Some(rebased) = create_import_path(self.filename, value, self.worklets_package_dir)
        else {
            return;
        };
        let new_str = self.builder.str(&rebased);
        *literal = self.builder.alloc_string_literal(SPAN, new_str, None);
    }
}

impl<'a, 'b> VisitMut<'a> for RelativeRequireRewriter<'a, 'b> {
    fn visit_call_expression(&mut self, call: &mut oxc_ast::ast::CallExpression<'a>) {
        walk_call_expression(self, call);

        let Expression::Identifier(ident) = &call.callee else {
            return;
        };
        if ident.name != "require" || self.bound_require_spans.contains(&ident.span) {
            return;
        }
        let Some(Argument::StringLiteral(arg)) = call.arguments.first_mut() else {
            return;
        };
        self.rebase(arg);
    }

    fn visit_import_expression(&mut self, import: &mut ImportExpression<'a>) {
        walk_import_expression(self, import);

        let Expression::StringLiteral(source) = &mut import.source else {
            return;
        };
        self.rebase(source);
    }
}

pub fn create_import_path(
    filename: &str,
    original: &str,
    worklets_package_dir: Option<&str>,
) -> Option<String> {
    let filename_path = PathBuf::from(filename);
    let file_dir = filename_path.parent()?;
    let resolved = file_dir.join(original);
    let resolved = normalize_path(&resolved);

    let worklets_dir = PathBuf::from(worklets_package_dir?).join(".worklets");

    let rel = pathdiff(&worklets_dir, &resolved)?;
    let mut out = to_posix(&rel.to_string_lossy());
    if !out.starts_with('.') && !out.starts_with('/') {
        out = format!("./{out}");
    }
    Some(out)
}

pub fn can_forward_module_import(module_name: &str, forwardable: &[String]) -> bool {
    forwardable
        .iter()
        .any(|forwardable_name| forwardable_name == module_name)
}

pub fn can_forward_relative_import(module_path: &str, relative_paths: &[String]) -> bool {
    if module_path.is_empty() {
        return false;
    }
    relative_paths
        .iter()
        .any(|relative_path| matches_filename_segment(module_path, relative_path))
}

fn matches_filename_segment(filename: &str, allowed_path: &str) -> bool {
    let allowed_segments: Vec<&str> = allowed_path.split('/').collect();
    let mut file_segments: Vec<&str> = filename.split('/').collect();
    if let Some(index) = file_segments.iter().rposition(|s| *s == "node_modules") {
        file_segments = file_segments.split_off(index + 1);
    }
    if allowed_segments.is_empty() {
        return false;
    }
    file_segments
        .windows(allowed_segments.len())
        .any(|window| window == allowed_segments.as_slice())
}

pub fn normalize_path(p: &Path) -> PathBuf {
    let is_absolute = p.is_absolute();
    let mut out: Vec<std::ffi::OsString> = Vec::new();
    for comp in p.components() {
        match comp {
            Component::ParentDir => {
                let can_pop = out
                    .last()
                    .map(|last| last != std::ffi::OsStr::new(".."))
                    .unwrap_or(false);
                if can_pop {
                    out.pop();
                } else if !is_absolute {
                    out.push(std::ffi::OsString::from(".."));
                }
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str().to_os_string()),
        }
    }
    out.iter().collect()
}

pub fn pathdiff(from: &Path, to: &Path) -> Option<PathBuf> {
    if from.is_absolute() != to.is_absolute() {
        return None;
    }
    let from = normalize_path(from);
    let to = normalize_path(to);

    let from_comps: Vec<_> = from.components().collect();
    let to_comps: Vec<_> = to.components().collect();

    let mut common = 0;
    while common < from_comps.len()
        && common < to_comps.len()
        && from_comps[common] == to_comps[common]
    {
        common += 1;
    }

    let mut result = PathBuf::new();
    for _ in common..from_comps.len() {
        result.push("..");
    }
    for comp in &to_comps[common..] {
        result.push(comp.as_os_str());
    }
    if result.as_os_str().is_empty() {
        Some(PathBuf::from("."))
    } else {
        Some(result)
    }
}

pub fn to_posix(s: &str) -> String {
    s.replace('\\', "/")
}
