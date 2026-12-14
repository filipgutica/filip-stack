---
name: vue-best-practices
description: Build, refactor, or review Vue components, composables, component contracts, and tests, including Vue Router, Pinia, VueUse, and Nuxt integration. Use for .vue files and TypeScript that supports Vue components. Default to Vue 3, Composition API, and script setup with TypeScript unless the project uses another style.
---

# Vue Best Practices

For Vue apps and libraries, inspect the component and nearby package patterns before editing. Follow project rules, public contracts and established component, package and test conventions over style defaults.

## Core Defaults

- Default to Vue 3, Composition API and `<script setup lang="ts">`. Prefer `<script>`, `<template>`, `<style>` order unless project or user instructions differ.
- Check the installed version. Getter-based `toRef`, `defineSlots` and named-tuple emits require 3.3+. `defineModel` is stable from 3.4.
- In 3.5+ prefer `useTemplateRef('name')` for static `ref="name"`, adding a generic when inference needs help. Keep `ref` and `shallowRef` for reactive state or older Vue.
- Reactive props destructuring defaults on in 3.5+. Prefer it in `<script setup>` where consistent. Pass `toRef(() => prop)` to ref consumers. Earlier versions need `props.foo` or a compatible prop ref.
- Prefer typed `defineProps`, `defineEmits`, `defineSlots` and `defineModel`. Use `v-model:prop` with `defineModel` for true two-way contracts, props and emits for parent-owned updates.
- Minimize source state. Derive with `computed` and reserve `watch` for side effects.

## Utilities vs Composables

Keep pure parsing, formatting, mapping and validation in utilities even when components call them. Extract local composables when Vue orchestration obscures a component, including shared reactive state, watchers, computed refs, reactive effects, injection and lifecycle hooks.

## Local Composable Defaults

Preserve intentional contracts. See `references/composables.md` for examples.

- API composables like `useDashboardApi` primarily return domain functions. Keep mutable refs internal. Expose owned readonly or computed coordination signals only as needed.
- Reactive-state composables take `Readonly<Ref<T>>` or `ComputedRef<T>` inputs and own all refs, computed values and locals they create. Return readonly refs or computed values and narrow actions.
- Expose owned mutable refs only as explicit child UI models for `v-model` or `v-bind`. Route other mutations through named actions. Never mutate caller refs or mix externally mutable inputs with unrelated mutable outputs.
- Prefer `refresh`, `open` or `selectRow` over setters like `setLoading`, `setError` or `setRows`.

## Reference Guide

Read only the references needed for the task:

- [Reactivity](references/reactivity.md) - refs, computed values, watchers, prop destructuring, async setup, and effect cleanup.
- [Composables](references/composables.md) - extraction, ownership, readonly inputs, return surfaces, and instance vs shared state.
- [Component data flow](references/component-data-flow.md) - props/events, models, injection, persistence, fetching, and navigation guards.
- [Component contracts](references/component-contracts.md) - typed props/emits/slots/models, slot payloads, and public API stability.
- [Component libraries and testing](references/component-libraries-and-testing.md) - examples, i18n, behavioral assertions, negative paths, and mock cleanup.
- [Template bindings](references/template-bindings.md) - event handlers, list keys, directive ordering, attrs, and expensive expressions.
- [Security](references/security.md) - templates, HTML, URLs, styles, auth storage, and secret exposure.

## Sources

Use the installed package version and current official docs for version-sensitive Vue/Nuxt/Pinia/VueUse questions. Context7 can help locate documentation; verify its version matches the project.

- Vue Guide and API: <https://vuejs.org/guide/> and <https://vuejs.org/api/>

- Vue Style Guide priority A/B/C: <https://vuejs.org/style-guide/>
- Nuxt docs: <https://nuxt.com/docs>
- VueUse docs: <https://vueuse.org/>
- Pinia docs: <https://pinia.vuejs.org/>

## Working Rules

- Keep templates declarative; move non-trivial branching, formatting, and derived data into script-level helpers or computed values.
- Prefer clear consumer-facing slot payloads. For row/table slots, prefer `{ row, column, rowIndex, selected }` over convenience values that hide data flow.
- As a local style default, prefer overload-style emits. Vue 3.3+ also supports named tuples; preserve the surrounding convention:

```ts
const emit = defineEmits<{
  (e: 'row:click', row: Row): void
}>()
```

- As a local API default, prefer explicit `Readonly<Ref<T>>` inputs for internal composables. Getter inputs and `MaybeRefOrGetter` are also valid when the intended caller contract benefits from them; normalize inside the reactive effect so dependencies are tracked.
- Preserve public APIs unless the user authorizes the intended contract change, including in unreleased packages.
- Do not add compatibility shims for unreleased APIs when the user asks for cleanup.

## Verification

- For Vue behavior changes, prefer component tests when user-visible behavior or slot/emit/model contracts are affected.
- Run the package or app's focused `typecheck`, `lint`, `stylelint`, unit, and component test commands as applicable.
- Treat existing tests as intended behavior by default. Update tests when the intended contract changes; do not weaken tests to fit an implementation.
