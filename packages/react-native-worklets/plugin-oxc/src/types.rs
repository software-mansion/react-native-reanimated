use std::collections::HashMap;

use oxc_span::Span;
use oxc_syntax::symbol::SymbolId;

use crate::options::PluginOptions;

const DEFAULT_FORWARDABLE_MODULE_NAMES: &[&str] = &["react-native-worklets"];

const DEFAULT_FORWARDABLE_RELATIVE_PATHS: &[&str] = &["react-native-worklets"];

pub const MODULE_SCOPE_RESERVED_NAMES: [&str; 4] = ["module", "exports", "require", "global"];

#[derive(Debug, Clone)]
pub enum ImportShape {
    Default,
    Named { imported: String },
    Namespace,
}

#[derive(Debug, Clone)]
pub struct ImportInfo {
    pub source: String,
    pub local: String,
    pub shape: ImportShape,
}

#[derive(Debug)]
pub struct State<'a> {
    pub opts: PluginOptions,

    pub worklet_number: u32,
    pub has_require_binding: bool,

    pub forwardable_module_names: Vec<String>,

    pub forwardable_relative_paths: Vec<String>,

    pub source_text: &'a str,

    pub emitted_files: Vec<(String, String)>,
    pub changed: bool,

    pub imports_by_symbol: HashMap<SymbolId, ImportInfo>,

    pub this_param_spans: HashMap<u32, Span>,

    pub error: Option<String>,
}

impl<'a> State<'a> {
    pub fn new(opts: PluginOptions, source_text: &'a str) -> Self {
        let user_forwarding = opts.import_forwarding.clone().unwrap_or_default();
        let mut forwardable_module_names: Vec<String> = DEFAULT_FORWARDABLE_MODULE_NAMES
            .iter()
            .map(|s| (*s).to_string())
            .collect();
        forwardable_module_names.extend(user_forwarding.module_names.unwrap_or_default());
        let mut forwardable_relative_paths: Vec<String> = DEFAULT_FORWARDABLE_RELATIVE_PATHS
            .iter()
            .map(|s| (*s).to_string())
            .collect();
        forwardable_relative_paths.extend(user_forwarding.relative_paths.unwrap_or_default());

        Self {
            opts,
            worklet_number: 1,
            has_require_binding: false,
            forwardable_module_names,
            forwardable_relative_paths,
            source_text,
            emitted_files: Vec::new(),
            changed: false,
            imports_by_symbol: HashMap::new(),
            this_param_spans: HashMap::new(),
            error: None,
        }
    }

    pub fn next_worklet_number(&mut self) -> u32 {
        let n = self.worklet_number;
        self.worklet_number += 1;
        n
    }
}
