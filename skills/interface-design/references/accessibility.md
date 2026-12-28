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
5. Does motion stop or reduce when reduced motion is on, and can people pause
   content that moves or plays by itself? (WCAG 2.3.3, 2.2.2, 1.4.2)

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
10. Can people extend or turn off a time limit? (WCAG 2.2.1)

## Understand with assistive technology

11. Does every control expose its name, role, and current state, and does its
    name contain its visible label? (WCAG 4.1.2, 2.5.3)
12. Are headings, lists, tables, landmarks, and field labels marked up as
    what they look like? (WCAG 1.3.1)
13. Is a change that does not move focus, such as "Saved" or a loading
    result, announced? (WCAG 4.1.3)
14. Is each error identified in text and tied to its field? (WCAG 3.3.1,
    1.3.1)
15. Does focusing a control or changing its value leave the page and context
    where they were, unless people were told first? (WCAG 3.2.1, 3.2.2)

## Test it

1. Run the scripts in [checks.md](checks.md) first. They cannot settle
   questions 6, 7, 13, or 15.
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
