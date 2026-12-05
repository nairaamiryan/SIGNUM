import { APP_NAME, Language, PASSWORD_RESET_TTL_MINUTES } from "./constants";

// The password reset email (KAN-37), in both Armenian variants. The text is built here,
// not in the i18n files, because the server has no access to the browser translations.

export interface EmailContent {
    subject: string;
    html: string;
    text: string;
}

interface ResetCopy {
    subject: string;
    greeting: string;
    intro: string;
    action: string;
    button: string;
    /** `{minutes}` is replaced by the lifetime of the link. */
    expiry: string;
    fallback: string;
    ignore: string;
}

const RESET_COPY: Record<Language, ResetCopy> = {
    [Language.HY_AM]: {
        subject: `${APP_NAME}. Գաղտնաբառի վերականգնում`,
        greeting: "Բարև ձեզ,",
        intro: `Մենք ստացել ենք ձեր ${APP_NAME} հաշվի գաղտնաբառը վերականգնելու հարցում։`,
        action: "Նոր գաղտնաբառ սահմանելու համար սեղմեք կոճակը։",
        button: "Վերականգնել գաղտնաբառը",
        expiry: "Հղումը գործում է {minutes} րոպե և կարելի է օգտագործել միայն մեկ անգամ։",
        fallback: "Եթե կոճակը չի աշխատում, պատճենեք այս հասցեն բրաուզերի հասցեագոտի մեջ։",
        ignore: "Եթե դուք չեք խնդրել գաղտնաբառի վերականգնում, պարզապես անտեսեք այս նամակը․ ձեր գաղտնաբառը կմնա անփոփոխ։",
    },
    [Language.HY_WM]: {
        subject: `${APP_NAME}. Գաղտնաբառի վերականգնում`,
        greeting: "Բարեւ ձեզ,",
        intro: `Ստացանք ձեր ${APP_NAME} հաշիւի գաղտնաբառը վերականգնելու խնդրանք մը։`,
        action: "Նոր գաղտնաբառ որոշելու համար սեղմեցէք կոճակը։",
        button: "Վերականգնել գաղտնաբառը",
        expiry: "Հղումը կը գործէ {minutes} րոպէ եւ կարելի է օգտագործել միայն մէկ անգամ։",
        fallback: "Եթէ կոճակը չի աշխատիր, պատճենեցէք այս հասցէն ձեր դիտարկիչին մէջ։",
        ignore: "Եթէ դուք գաղտնաբառի վերականգնում չէք խնդրած, պարզապէս անտեսեցէք այս նամակը․ ձեր գաղտնաբառը անփոփոխ պիտի մնայ։",
    },
};

export function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

export function passwordResetEmail({
    resetUrl,
    language,
    ttlMinutes = PASSWORD_RESET_TTL_MINUTES,
}: {
    resetUrl: string;
    language: Language;
    ttlMinutes?: number;
}): EmailContent {
    const copy = RESET_COPY[language] ?? RESET_COPY[Language.HY_AM];
    const expiry = copy.expiry.replace("{minutes}", String(ttlMinutes));
    const url = escapeHtml(resetUrl);

    const text = [
        copy.greeting,
        "",
        copy.intro,
        copy.action,
        "",
        resetUrl,
        "",
        expiry,
        copy.ignore,
    ].join("\n");

    const html = `<!doctype html>
<html lang="hy">
  <body style="margin:0;padding:24px;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#18181b;">
    <div style="max-width:480px;margin:0 auto;padding:24px;background:#ffffff;border-radius:12px;">
      <h1 style="margin:0 0 16px;font-size:20px;">${escapeHtml(APP_NAME)}</h1>
      <p style="margin:0 0 12px;">${escapeHtml(copy.greeting)}</p>
      <p style="margin:0 0 12px;">${escapeHtml(copy.intro)}</p>
      <p style="margin:0 0 20px;">${escapeHtml(copy.action)}</p>
      <p style="margin:0 0 20px;">
        <a href="${url}" style="display:inline-block;padding:12px 20px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:bold;">${escapeHtml(copy.button)}</a>
      </p>
      <p style="margin:0 0 12px;font-size:14px;color:#52525b;">${escapeHtml(expiry)}</p>
      <p style="margin:0 0 4px;font-size:13px;color:#52525b;">${escapeHtml(copy.fallback)}</p>
      <p style="margin:0 0 16px;font-size:13px;word-break:break-all;"><a href="${url}" style="color:#2563eb;">${url}</a></p>
      <p style="margin:0;font-size:13px;color:#52525b;">${escapeHtml(copy.ignore)}</p>
    </div>
  </body>
</html>`;

    return { subject: copy.subject, html, text };
}
