# Plan: Java, C#, Rust, PHP and Ruby language plugins

Delete this file when every phase is done. One commit per phase.

- [x] Phase 0: grammars (java, c-sharp, rust, php, ruby) load in web-tree-sitter 0.25 and run a query
- [x] Phase 1: core: files declare a namespace (`@declares.name`), `ResolveContext.declaredBy`, re-resolve on change, parse cache
- [x] Phase 2: lang-java + examples/java-shop
- [x] Phase 3: lang-csharp + examples/csharp-shop
- [x] Phase 4: lang-rust + examples/rust-shop
- [x] Phase 5: lang-php + examples/php-shop
- [x] Phase 6: lang-ruby + examples/ruby-shop and examples/rails-shop (roots come from the file set, so no configFiles)
  - `require_relative` / `require` of project files, kept for plain Ruby; stdlib and gem requires stay external
  - Constant references (`Order`, `Billing::Invoice`, `::Order`) resolve to project files by Zeitwerk naming
    (`Billing::Invoice` → `billing/invoice.rb`) under autoload roots: every `app/*` folder, plus `lib/`
  - Lexical nesting: inside `module Shop`, `Order` tries `Shop::Order`, then `Order`
  - One edge per constant per file (first line), so heavy use does not inflate weights
  - rails-shop: no `require` lines in `app/`, and a layer violation that is only visible through constants
  - Deferred (not in this plan): the Gemfile.lock gem graph, versions, transitive gems and Bundler group policy,
    from the "Update on ruby support" section below. Plumbline models dependencies between project files; gems count
    only as external imports. This needs its own design: an external-dependency model in core and output, for
    every language
- [ ] Phase 7: examples/js-shop (JavaScript via lang-typescript, jsconfig.json), README, roadmap

## Update on ruby support:

```
# Task: Expand Ruby Dependency Detection Beyond `require` Statements

## Problem Statement
Currently, our Ruby dependency scanner relies strictly on static `require` and `require_relative` statements. In Ruby on Rails applications, this creates severe false negatives (passing checks that should fail) because Rails loads dependencies implicitly rather than via explicit `require` lines:
1. **Bundler Auto-Requiring:** `config/application.rb` runs `Bundler.require(*Rails.groups)`, automatically loading all gems declared in the `Gemfile` without explicit `require` statements in the codebase.
2. **Zeitwerk Autoloading:** Rails dynamically resolves constants (e.g., `Sidekiq`, `Devise`, `Stripe::Charge`) to files at runtime based on naming conventions, bypassing `require`.
3. **Metaprogramming & Conditional Loads:** Gems and initializers frequently use `autoload`, `const_get`, or dynamic `require` calls inside blocks that static line parsing misses.

## Required Implementation Changes
Update the Ruby dependency analyzer to use a multi-layered detection strategy instead of relying solely on `require` parsing:

### 1. Manifest & Lockfile Parsing (Primary Source of Truth)
* **`Gemfile.lock`:** Parse the `GEM` -> `specs:` section (as well as `GIT` and `PATH` sections) to extract the complete graph of resolved direct and transitive gem dependencies along with their exact versions.
* **`Gemfile` (Group Filtering):** Parse the `Gemfile` to map direct dependencies to their Bundler groups (e.g., `:default`, `:production`, `:development`, `:test`). Ensure production/security checks evaluate `:default` and `:production` gems (plus their transitive dependencies from `Gemfile.lock`), while allowing `:development` and `:test` groups to be excluded or flagged separately depending on policy.

### 2. File-Level Usage Tracking (If Call-Site Mapping is Required)
* Do not rely solely on `require` to determine if or where a gem is actively used in source files.
* Map installed gems to their expected top-level Ruby module/class namespaces (e.g., `sidekiq` -> `Sidekiq`, `pg` -> `PG`, `aws-sdk-s3` -> `Aws::S3`).
* Scan the AST for constant references (`Const` / `Colon2` / `Colon3` nodes) matching those namespaces to identify actual usage sites.

### 3. Retain `require` / `require_relative` Scanning as a Fallback
* Keep existing `require` and `require_relative` AST/regex scanning to catch:
  * Non-Rails plain Ruby scripts that do not use Bundler.
  * Gems declared with `require: false` in the `Gemfile` that are conditionally required later in specific files.
  * Standard library dependencies (e.g., `net/http`, `json`, `open3`) that do not appear in `Gemfile.lock`.

## Acceptance Criteria
- [ ] A standard Rails app with gems listed in `Gemfile`/`Gemfile.lock` and zero explicit `require` lines in `app/` or `lib/` accurately reports all direct and transitive dependencies.
- [ ] Gems scoped strictly to `:test` or `:development` in the `Gemfile` are properly distinguished from production dependencies.
- [ ] Gems marked `require: false` in `Gemfile` are still tracked as installed in `Gemfile.lock`, and their specific `require` call sites are detected if present.
- [ ] Standard library `require` statements (not in `Gemfile.lock`) continue to be detected.
```
