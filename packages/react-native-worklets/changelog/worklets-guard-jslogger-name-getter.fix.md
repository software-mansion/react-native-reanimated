Guard the `name` property lookup in `JSLogger::handleJSError` so a throwing `name` getter falls back to `WorkletsError` instead of escaping the Debug error handler.
