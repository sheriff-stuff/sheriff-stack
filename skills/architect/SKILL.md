---
name: architect
description: "Use only when the user says 'architect', or another skill or subagent runs it. Designs the types, signatures and module boundaries of a change before any code is written."
---

# Architect

Before writing code, trace every system the change touches, then sketch two different shapes for it (types, signatures, module boundaries) and pick the one where each piece of state has one owner, each task has one way to do it, and callers need to know least. Redesign instead of patching if workarounds repeat.