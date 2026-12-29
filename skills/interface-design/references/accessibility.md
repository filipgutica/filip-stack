# Accessibility

Questions and tests for an accessibility audit, or for the accessibility part
of a review. The thresholds are in [standards.md](standards.md), at WCAG 2.2
level AA. Answer each question that applies with yes or no, and quote the
element that decides it. A "no" is a finding.

## See and perceive

1. Do text and the visual information needed to identify each control and
   its state meet the contrast thresholds in both themes, apart from the
   documented exceptions? (WCAG 1.4.3, 1.4.11)
2. Is every state or series told apart by more than color? (WCAG 1.4.1)
3. Does each image or icon that carries meaning have a text alternative that
   says it, and is decoration hidden from assistive technology? (WCAG 1.1.1)
4. Does the content reflow at 320 CSS pixels wide without sideways
   scrolling, apart from content that needs two dimensions, and work with
   text at 200%? (WCAG 1.4.10, 1.4.4)
5. Does content that moves or updates by itself, or audio that plays by
   itself, meet its criterion? Read the durations, accepted controls, and
   exceptions there before you decide.
   ([WCAG 2.2.2](https://www.w3.org/TR/WCAG22/#pause-stop-hide),
   [1.4.2](https://www.w3.org/TR/WCAG22/#audio-control))

## Operate

6. Can people reach and use every function with the keyboard alone, and leave
   every part, such as an embedded editor? (WCAG 2.1.1, 2.1.2)
7. Does focus move in an order that follows the task? Does it enter a dialog
   that opens, stay in it while it is modal, and return to the control that
   opened it? (WCAG 2.4.3)
8. Is keyboard focus visible on every interactive element and never hidden?
   (WCAG 2.4.7, 2.4.11)
9. Is each pointer target at least 24 by 24 CSS pixels, or does it pass the
   24px circle spacing test, apart from the documented exceptions?
   (WCAG 2.5.8)
10. Does each time limit meet one of the options or exceptions in
    [WCAG 2.2.1](https://www.w3.org/TR/WCAG22/#timing-adjustable)? Read them
    before you decide; a single chance to extend is not enough.

## Understand with assistive technology

11. Does every control expose its name, role, and current state, and does its
    name contain its visible label? (WCAG 4.1.2, 2.5.3)
12. Are headings, lists, tables, and landmarks marked up as what they look
    like? (WCAG 1.3.1)
13. Can people see what to enter in each field, from a label or instruction
    for the field or its group, and does the code expose the same
    relationship? (WCAG 3.3.2, 1.3.1)
14. Can assistive technology present each status message, such as "Saved",
    "Loading", or "5 results", without moving focus? Content that a person
    opens, such as an accordion panel, is not a status message. (WCAG 4.1.3)
15. Is each error identified in text, and is its field named or marked?
    (WCAG 3.3.1)
16. Does moving focus to a control never change the page or context by itself?
    (WCAG 3.2.1)
17. Does changing a control's value leave the page and context where they
    were, unless people were told before using it? (WCAG 3.2.2)

## Beyond level AA

18. Does motion stop or reduce when reduced motion is on? This is good practice
    and WCAG 2.3.3 at level AAA, so report it apart from AA failures.

## Test it

1. Run the scripts in [checks.md](checks.md) first. They cannot settle
   questions 6, 7, 14, 16, or 17.
2. Complete each main task with the keyboard only: Tab, Shift+Tab, Enter,
   Space, Escape, and arrow keys in menus, tabs, and lists. Record where focus
   goes at each step.
3. Read the accessibility tree for each control's name, role, and state. This
   shows what is exposed, not what a screen reader says. Try VoiceOver or
   NVDA when one is available. Otherwise report screen reader behavior as
   not tested.
4. From a mockup or screenshot alone, answer only what is visible. List the
   rest as questions for the build.

## Report

Rank by who is blocked and from which task. Give each finding the element,
the WCAG criterion, the change, and how to check it. Then list what was not
tested. A clean result covers only what was checked; do not call the screen
WCAG conformant.
