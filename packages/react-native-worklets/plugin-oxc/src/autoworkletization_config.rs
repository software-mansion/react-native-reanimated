use std::collections::{HashMap, HashSet};

use napi::bindgen_prelude::Either;

use crate::options::AutoworkletizationConfig;

#[derive(Debug, Default)]
pub struct Autoworkletization {
    pub functions: HashMap<String, Vec<(usize, Argument)>>,
    pub chains: Vec<Chain>,
}

#[derive(Debug, Clone)]
pub enum Argument {
    Value { function: bool, object: bool },
    Keys(Vec<String>),
    AllKeys,
}

#[derive(Debug)]
pub struct Chain {
    pub roots: HashSet<String>,
    pub callbacks: HashSet<String>,
}

pub fn resolve_autoworkletization(
    user_configs: Vec<AutoworkletizationConfig>,
) -> Result<Autoworkletization, String> {
    let mut resolved = Autoworkletization::default();
    for (name, index, argument) in worklets_functions() {
        resolved
            .functions
            .entry(name.to_string())
            .or_default()
            .push((index, argument));
    }
    for config in user_configs {
        for (name, arguments) in config.functions.unwrap_or_default() {
            for (index, argument) in arguments {
                let position = index
                    .parse::<usize>()
                    .map_err(|_| format!("'{index}' isn't an argument index of '{name}'."))?;
                let argument = resolve_argument(argument)
                    .ok_or_else(|| format!("Invalid config of argument {index} of '{name}'."))?;
                resolved
                    .functions
                    .entry(name.clone())
                    .or_default()
                    .push((position, argument));
            }
        }
        for chain in config.chains.unwrap_or_default() {
            resolved.chains.push(Chain {
                roots: chain.roots.into_iter().collect(),
                callbacks: chain.callbacks.into_iter().collect(),
            });
        }
    }
    Ok(resolved)
}

fn worklets_functions() -> Vec<(&'static str, usize, Argument)> {
    vec![
        ("scheduleOnUI", 0, FUNCTION),
        ("runOnUISync", 0, FUNCTION),
        ("runOnUIAsync", 0, FUNCTION),
        ("runOnRuntimeSync", 1, FUNCTION),
        ("runOnRuntimeAsync", 1, FUNCTION),
        ("scheduleOnRuntime", 1, FUNCTION),
        ("runOnRuntimeSyncWithId", 1, FUNCTION),
        ("runOnRuntimeAsyncWithId", 1, FUNCTION),
        ("scheduleOnRuntimeWithId", 1, FUNCTION),
        ("createWorkletRuntime", 0, keys(&["initializer"])),
        ("createWorkletRuntime", 1, FUNCTION),
        (
            "createShareable",
            2,
            keys(&["hostDecorator", "guestDecorator"]),
        ),
        (
            "registerCustomSerializable",
            0,
            keys(&["determine", "pack", "unpack"]),
        ),
    ]
}

const FUNCTION: Argument = Argument::Value {
    function: true,
    object: false,
};

fn keys(names: &[&str]) -> Argument {
    Argument::Keys(names.iter().map(|name| (*name).to_string()).collect())
}

fn resolve_argument(argument: Either<String, crate::options::KeysArgument>) -> Option<Argument> {
    match argument {
        Either::A(kind) => match kind.as_str() {
            "function" => Some(FUNCTION),
            "object" => Some(Argument::Value {
                function: false,
                object: true,
            }),
            "functionOrObject" => Some(Argument::Value {
                function: true,
                object: true,
            }),
            _ => None,
        },
        Either::B(argument) => match argument.keys {
            Either::A(keys) if keys == "all" => Some(Argument::AllKeys),
            Either::A(_) => None,
            Either::B(keys) => Some(Argument::Keys(keys)),
        },
    }
}
