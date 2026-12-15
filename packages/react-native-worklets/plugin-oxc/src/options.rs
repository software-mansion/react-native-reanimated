use std::collections::HashMap;

use napi::bindgen_prelude::Either;
use napi_derive::napi;

#[napi(object)]
#[derive(Default, Clone, Debug)]
pub struct ImportForwarding {
    pub module_names: Option<Vec<String>>,
    pub relative_paths: Option<Vec<String>>,
}

#[napi(object)]
#[derive(Clone, Debug)]
pub struct KeysArgument {
    pub keys: Either<String, Vec<String>>,
}

#[napi(object)]
#[derive(Clone, Debug)]
pub struct AutoworkletizationChain {
    pub roots: Vec<String>,
    pub callbacks: Vec<String>,
}

#[napi(object)]
#[derive(Default, Clone, Debug)]
pub struct AutoworkletizationConfig {
    pub functions: Option<HashMap<String, HashMap<String, Either<String, KeysArgument>>>>,
    pub chains: Option<Vec<AutoworkletizationChain>>,
}

#[napi(object)]
#[derive(Default, Clone, Debug)]
pub struct PluginOptions {
    pub autoworkletization: Option<Vec<AutoworkletizationConfig>>,

    pub import_forwarding: Option<ImportForwarding>,

    pub env_name: Option<String>,

    pub plugin_version: Option<String>,

    pub in_place: Option<bool>,

    pub hash_root: Option<String>,
}
