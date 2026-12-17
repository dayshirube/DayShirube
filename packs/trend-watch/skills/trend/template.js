"use strict";
(() => {


  TREND.edition({
    date: "<日付>",
    themes: ["…"],
    widgets: {},
    stories: [
      {
        id: "…", slot: "work", theme: "…", status: "初掲載", read: "4分", short: "…",

        title: "…",
        lead: "…",
        cover: { image: "…" },
        why: "…",
        blocks: [


          { type: "callout", kind: "me", text: "…" },
        ],
        quiz: { q: "…", choices: ["…", "…", "…"], answer: 0, explain: "…" },
        terms: [{ term: "…", text: "…" }],
        next: ["…", "…"],
        ask: ["…"],
        sources: [{ title: "…", by: "…", kind: "公式", url: "https://…" }],
      },
      { id: "…", slot: "interest",  },
      { id: "…", slot: "world",  },
      { id: "…", slot: "detour",  },
    ],
    briefs: [
      { theme: "…", title: "…", by: "…", url: "https://…" },
    ],
  });
})();
