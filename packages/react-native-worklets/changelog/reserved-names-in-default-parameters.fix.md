Keep the outer value in a default parameter when the function body declares a variable with the same name, for example in `function read(x = global) { let global = 2; return x; }`.
