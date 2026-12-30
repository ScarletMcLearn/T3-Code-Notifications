# Test notifications and set volume. See README.md.
node "$PSScriptRoot\src\notifier.js" @(if ($args.Count) { $args } else { "test" })
