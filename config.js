// =====================================================================
// NIGHT DUTY REPORT - CONFIGURATION
// Edit only this file to change buildings, floors or report title.
// After editing, bump CACHE_VERSION in sw.js and the ?v= numbers in index.html.
// =====================================================================

window.APP_CONFIG = {
  reportTitle: "Control Duty - Night Surveillance Report",
  companyName: "", // optional, shown above the title in Excel

  // Photos placed side by side in one Excel row. Extra photos go to the next row.
  photosPerRow: 2,

  // Photo compression (keeps Excel small enough for WhatsApp)
  photoMaxSide: 1000,   // px, longest side
  photoQuality: 0.6,    // JPEG quality 0-1

  // Creator credit. Shown at the bottom of the app and from Settings > About & Suggestions.
  // Not printed in the Excel report. Set a keyword only if the card should be hidden behind
  // 5 taps on the title bar (then also set showFooter: false).
  // NOTE: this file is public, so the keyword is a convenience, not a security lock.
  credit: {
    keyword: "",                   // "" = no keyword needed
    heading: "Designed & Developed by",
    name: "Ahsanul Haque",
    role: "Manager - Production",
    units: ["HIP", "RPL", "SHINE"],
    photo: "icons/creator.jpg",    // "" = no photo
    contactNote: "Have a suggestion or need a new feature? Contact me:",
    phone: "+880 1844-665035",     // "" = hide Call and WhatsApp buttons
    whatsapp: true,                // show WhatsApp button for the same number
    email: "",                     // e.g. "name@company.com"; "" = hide
    showFooter: true               // show "Designed & Developed by" at the bottom of the app
  },

  // Buildings in alphabetical order. Floors stay in the order given (physical order).
  // A building with no floors: leave floors as [] (floor is then not asked, Excel shows "-").
  // Order here = order in the app and in the Excel report.
  buildings: [
    { name: "ABS Plant",         floors: [] },
    { name: "Building 05",       floors: ["Ground Floor", "1st Floor", "B5 Assembly Floor"] },
    { name: "Building 15",       floors: ["Assembly Floor", "Ground Floor IMM", "WIP Store"] },
    { name: "Building 17 (IMM)", floors: [] },
    { name: "Metal Shed",        floors: [] },
    { name: "Tool Room",         floors: [] }
  ]
};
