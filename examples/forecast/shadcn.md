# Choose a background worker with shadcn MCP

Compare three ways to approve a forecast and reopen its result. Test the
Next.js example without an account, database or running app.

Use Bash or Zsh on macOS or Linux with Git, npm 11 and Node 24.24+ on 24.x.
Review [shadcn 4.24.1](https://www.npmjs.com/package/shadcn/v/4.24.1) and
[the registry release](https://github.com/primitivesystemsdev/typescript-sdk/releases/tag/registry-v1.0.1).
Only setup, search and installation need network access.

## Start in a private demo folder

Already use shadcn? [Keep your existing project](#use-an-existing-project).

```sh
demo=$(mktemp -d "$HOME/primitive-sdk.XXXXXXXX") && cd "$demo" &&
  printf '%s\n' '{"name":"primitive-sdk-demo","private":true}' > package.json &&
  printf '%s\n' '{"compilerOptions":{"paths":{"@/*":["./*"]}}}' > tsconfig.json &&
  touch globals.css &&
  cat > components.json <<'JSON'
{
  "style": "new-york",
  "tailwind": {"config":"","css":"globals.css","baseColor":"neutral","cssVariables":true},
  "aliases": {"components":"@/components","utils":"@/lib/utils"},
  "registries": {
    "@primitive-sdk": "https://github.com/primitivesystemsdev/typescript-sdk/releases/download/registry-v1.0.1/{name}.json"
  }
}
JSON
```

Open this folder in your editor and [compare the examples](#compare-the-examples).

## Use an existing project

From a clean project with `components.json` and `tsconfig.json`, check
`registries` for `@primitive-sdk`. This is a [project alias](https://ui.shadcn.com/docs/registry/namespace).
Reuse it only if the URL matches the demo exactly. If it points elsewhere,
leave it alone and use the [commit-pinned Next.js commands](next.md#add-the-example).

If the alias is free, add it and check the `components.json` diff.

```sh
npx --workspaces=false --ignore-scripts --yes shadcn@4.24.1 registry add '@primitive-sdk=https://github.com/primitivesystemsdev/typescript-sdk/releases/download/registry-v1.0.1/{name}.json'
```

## Compare the examples

Set your [MCP client](https://ui.shadcn.com/docs/mcp) to run
`npx --workspaces=false --ignore-scripts --yes shadcn@4.24.1 mcp` in the
folder with `components.json`. Reconnect the server after an edit. An
unscoped search can miss the registry, so ask your agent explicitly.

> Use `search_items_in_registries` with `{"registries":["@primitive-sdk"],"query":"forecast"}`.
> Compare the three forecasts with `view_items_in_registries`. Which one
> fits an existing Next.js 16 app with PostgreSQL and sign-in? Stop before
> changing files, installing packages or contacting a job service.

| Choose one | What you get | Files including dependencies |
| --- | --- | ---: |
| [forecast-routes](routes.md#add-the-example-with-shadcn) | Approval POST and status GET | 6 |
| [forecast-postgres](postgres.md) | Both routes plus storage and SQL | 9 |
| [forecast-nextjs](next.md#add-the-example) | Routes, storage, App Router adapters, price review and React view | 18 |

> Inspect `@primitive-sdk/forecast-nextjs` and its two pinned GitHub
> dependencies. Explain which files I need to connect to my session and
> database. Show the preview command and wait for me to run it.

If MCP finds nothing, check its working directory and try the same search.

```sh
npx --workspaces=false --ignore-scripts --yes shadcn@4.24.1 search @primitive-sdk --query forecast
```

## Preview and test one install

If the project has `@primitivesystemsdev/sdk` or `examples/primitive-forecast/`,
[keep your files](next.md#keep-your-existing-files) and skip this install.

```sh
npm_config_ignore_scripts=true npx --workspaces=false --ignore-scripts --yes shadcn@4.24.1 add @primitive-sdk/forecast-nextjs --dry-run
```

Expect **18 files and one npm dependency**. The Next.js item adds nine
files to the nine from PostgreSQL and the routes. If the preview matches,
install once and review the files and npm lockfile.

```sh
npm_config_ignore_scripts=true npm_config_save_exact=true npx --workspaces=false --ignore-scripts --yes shadcn@4.24.1 add @primitive-sdk/forecast-nextjs --yes
```

Confirm SDK 0.2.3, then run the offline tests with simulated replies.

```sh
node --test examples/primitive-forecast/*.test.mts
```

Expect **36 passing tests**. Routes stay unmounted and SQL stays unapplied.
Removing the alias leaves installed files in place.
