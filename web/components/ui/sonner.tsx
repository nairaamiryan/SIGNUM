"use client";

import { Toaster as Sonner, type ToasterProps } from "sonner";
import { useTheme } from "@/components/ThemeProvider";

/** App-wide toast host. Notifications are created with `toast.success(...)` from "sonner". */
function Toaster(props: ToasterProps) {
    const { resolvedTheme } = useTheme();

    return (
        <Sonner
            theme={resolvedTheme}
            position="top-center"
            className="toaster group"
            style={
                {
                    "--normal-bg": "var(--popover)",
                    "--normal-text": "var(--popover-foreground)",
                    "--normal-border": "var(--border)",
                } as React.CSSProperties
            }
            {...props}
        />
    );
}

export { Toaster };
