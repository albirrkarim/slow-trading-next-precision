/** Class on a toolbar button's text; hidden while the toolbar is narrow. */
const LABEL = "toolbar-label";

/**
 * Icon-only toolbar buttons in a narrow chart (a grid cell, a laptop).
 * The toolbar box gets `sx(width)`; each button wraps its text in
 * `<span className={toolbarCompact.label}>` and keeps a `title`, which
 * becomes its tooltip and accessible name once the text is hidden. It
 * follows the toolbar's own width, not the window's.
 */
const toolbarCompact = {
  label: LABEL,
  /** Toolbar styles: narrower than `width` px, labelled buttons show only their icon. */
  sx: (width: number) => ({
    containerType: "inline-size",
    [`@container (max-width: ${width - 1}px)`]: {
      [`& .${LABEL}`]: { display: "none" },
      [`& .MuiButton-root:has(.${LABEL})`]: { minWidth: 0, px: 1 },
      [`& .MuiButton-root:has(.${LABEL}) .MuiButton-startIcon`]: { mx: 0 },
    },
  }),
};

export default toolbarCompact;
