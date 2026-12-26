# React and ReUI for the interface

The dashboard and the payment page move from Effect UI to React with ReUI components (Base UI underneath, Tailwind v4). The owner decided this on 26 December 2026: "some interaction act weirdo. That's the reason why I ask you to redo with REUI". Every page was already being redrawn, so the views were going to be rewritten either way.

This replaces the Effect UI part of ADR 0001. Effect v4 stays on the backend and inside the SDK; the interface calls the SDK through its Promise client. We give up one effect system from database to screen, and in return get list, menu, sheet and form behaviour that many products already rely on.

Pages move one section at a time. Until a section has moved, its Effect UI version stays live. ReUI's free components only: paid blocks need a licence, and none is held.
