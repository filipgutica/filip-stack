# Visual shapes

Copy the shape that fits, then cut it to the calls, files, props, states and boundaries that make the point. Use the project's real names.

Use a `diff` block when the surrounding shape already exists. Keep a few unchanged lines, so the reviewer sees where the change sits.

## Call tree

Indent each call under its caller.

```diff
 submitForm
   createSession
     persistPrompt
+    expandSkillMention
     launchAgent
   navigateToSession
+    subscribeToEvents
```

## Component tree

Include the state and module boundaries that matter. Add a path or package where ownership is the point.

```diff
 <SessionPage> (apps/example/src/routes/session.tsx)
   useSessionEvents()
   <SessionToolbar>
+    <RunSkillButton /> (packages/ui)
   <SessionTimeline>
```

## File tree

Keep it shallow. Say what each part owns in a short comment.

```diff
 src/
 ├── commands/          # parses user actions
-└── transport.ts
+└── transport/         # sends API requests
+    ├── client.ts
+    └── stream.ts
```

## Pseudocode

Show the decision, not the syntax.

```diff
 on(save)
-  write content
+  if content is unchanged
+    return cached result
+  write new content
+  invalidate cache
```

## Mermaid

GitHub renders it in the PR body. Name the real parts, and label each arrow with what crosses it.

```mermaid
sequenceDiagram
    participant UI
    participant Daemon
    UI->>Daemon: send expanded prompt
    Daemon-->>UI: stream result
```

## Whole block

Show the complete block without `diff` marks when most of it is new, when a cut would hide ownership or order, or when the reviewer needs the exact target shape, such as a config format others will copy.

```ts
function expandSkill(command: string): string {
  const skillName = command.slice(1)
  return `use the ${skillName} skill`
}
```

## Rendered image

A PR body cannot show an HTML page, so build one focused page and use a screenshot of it. Keep both files in a temporary folder outside the repository. When you cannot take a screenshot, use Mermaid or a text view instead.

- For a UI, match the product's colors, type, spacing and components. Use real labels, and sample data without secrets or personal data.
- Make the text readable at the width of a PR body.
- Caption it as an illustration and give it alt text. A drawing of the result is not Evidence, which needs a screenshot of the running app.
- When you cannot upload the image, give the user its file path and where it goes. Leave no broken link in the body.
