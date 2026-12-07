"use client";

interface SettingSwitchProps {
    id: string;
    label: string;
    description: string;
    checked: boolean;
    disabled?: boolean;
    onToggle: () => void;
}

/** A labelled on/off switch of the settings page. */
export default function SettingSwitch({
    id,
    label,
    description,
    checked,
    disabled = false,
    onToggle,
}: SettingSwitchProps) {
    return (
        <div className="flex items-start justify-between gap-4">
            <div className="flex flex-col gap-1">
                <label id={`${id}-label`} className="font-medium">
                    {label}
                </label>
                <p id={`${id}-description`} className="text-sm text-muted-foreground">
                    {description}
                </p>
            </div>

            <button
                type="button"
                role="switch"
                aria-checked={checked}
                aria-labelledby={`${id}-label`}
                aria-describedby={`${id}-description`}
                disabled={disabled}
                onClick={onToggle}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 ${
                    checked ? "bg-primary" : "bg-input"
                }`}
            >
                <span
                    aria-hidden="true"
                    className={`inline-block size-5 rounded-full bg-background shadow transition-transform ${
                        checked ? "translate-x-5" : "translate-x-0.5"
                    }`}
                />
            </button>
        </div>
    );
}
