import type { Metadata } from "next";
import ResetPasswordForm from "@/components/auth/ResetPasswordForm";

// The link in the email carries the secret token. Keep it out of the Referer header of any
// request the page makes and out of search engines.
export const metadata: Metadata = {
    referrer: "no-referrer",
    robots: { index: false, follow: false },
};

export default async function ResetPasswordPage({
    searchParams,
}: {
    searchParams: Promise<{ token?: string | string[] }>;
}) {
    const { token } = await searchParams;
    return <ResetPasswordForm token={typeof token === "string" ? token : ""} />;
}
