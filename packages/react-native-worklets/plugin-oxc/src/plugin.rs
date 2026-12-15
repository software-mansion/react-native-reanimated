use oxc_allocator::Allocator;
use oxc_ast::AstBuilder;
use oxc_ast::ast::Program;
use oxc_ast_visit::VisitMut;
use oxc_semantic::Scoping;

use crate::autoworkletization::add_directives_to_known_callbacks;
use crate::autoworkletization_config::resolve_autoworkletization;
use crate::types::State;
use crate::worklet_pass::WorkletPass;

pub fn process_program<'a>(
    program: &mut Program<'a>,
    state: &mut State<'a>,
    scoping: &mut Scoping,
    builder: AstBuilder<'a>,
    allocator: &'a Allocator,
    filename: &str,
) -> Vec<(String, String)> {
    let configs = state.opts.autoworkletization.take().unwrap_or_default();
    match resolve_autoworkletization(configs) {
        Ok(config) => {
            state.error = add_directives_to_known_callbacks(program, &config, &*scoping, builder);
        }
        Err(message) => state.error = Some(message),
    }

    WorkletPass::new(state, scoping, builder, allocator, filename).visit_program(program);

    std::mem::take(&mut state.emitted_files)
}
