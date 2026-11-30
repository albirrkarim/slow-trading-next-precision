"use client";

import { Box, Tooltip } from "@mui/material";
import { keyframes } from "@mui/system";

const pulse = keyframes`
  0% { transform: scale(1); opacity: 0.7; }
  70% { transform: scale(2.6); opacity: 0; }
  100% { transform: scale(2.6); opacity: 0; }
`;

/** A pulsing green dot: the chart is streaming live. */
export default function LivePulse() {
  return (
    <Tooltip title="Live: streaming from Binance">
      <Box
        aria-label="Live"
        role="status"
        sx={{ alignItems: "center", display: "inline-flex", height: 20, justifyContent: "center", width: 20 }}
      >
        <Box sx={{ height: 8, position: "relative", width: 8 }}>
          <Box
            sx={{
              animation: `${pulse} 1.8s ease-out infinite`,
              bgcolor: "success.main",
              borderRadius: "50%",
              inset: 0,
              position: "absolute",
              "@media (prefers-reduced-motion: reduce)": { animation: "none" },
            }}
          />
          <Box sx={{ bgcolor: "success.main", borderRadius: "50%", inset: 0, position: "absolute" }} />
        </Box>
      </Box>
    </Tooltip>
  );
}
