const escapeHtml = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export function verificationEmail(first, otp, origin, seconds = 600) {
  const duration =
    seconds % 60 === 0
      ? seconds / 60 + " minute" + (seconds === 60 ? "" : "s")
      : seconds + " seconds";
  const paragraphs = [
    "The Fairy Post",
    "Hello " + first + ",",
    "A little fairy has delivered your verification code.",
    otp,
    "Enter this code to unlock your personal invitation.",
    "This code expires in " +
      duration +
      " and works only once. Use the most recent code you requested.",
    "Please keep this code private.\n\nIf you did not request this code, you can safely ignore this email.",
    "With love,\nThe Fairy Post",
  ];
  const logo = escapeHtml(new URL("/a/icon.png", origin).href);
  return {
    subject: "Your Fairy Post verification code",
    text: paragraphs.join("\n\n"),
    html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark">
<style>body,table,td{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}table{mso-table-lspace:0;mso-table-rspace:0} @media(prefers-color-scheme:dark){.ground{background:#1e1424!important}.card{background:#2a1d32!important;color:#f6edf5!important}.title{color:#e3b7c6!important}.digits{background:#f3ebf2!important;color:#4d1f57!important}}</style></head>
<body style="margin:0;padding:0"><table class="ground" role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f3ebf2" style="background:#f3ebf2"><tr><td align="center" style="padding:20px 8px">
<!--[if mso]><table role="presentation" width="480" align="center"><tr><td><![endif]-->
<table class="card" role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#fffdfc" style="table-layout:fixed;max-width:480px;background:#fffdfc;border-radius:24px;border:1px solid #e3b7c6;border-top:4px solid #c6a14e;font:16px/1.55 Arial,sans-serif;color:#2b1f33"><tr><td align="center" style="padding:24px 18px;word-break:break-word;overflow-wrap:anywhere">
<img width="88" height="88" src="${logo}" alt="The Fairy Post" style="display:block;border:0;border-radius:50%">
<h1 class="title" style="color:#6c2f78;font:normal 34px Georgia,serif;margin:8px 0 22px">The Fairy Post</h1>
<p>Hello ${escapeHtml(first)},</p><p>${paragraphs[2]}</p>
<table role="presentation" align="center" cellspacing="0" cellpadding="0"><tr><td class="digits" dir="ltr" align="center" bgcolor="#f3ebf2" style="white-space:nowrap;border-radius:18px;background:#f3ebf2;color:#6c2f78;letter-spacing:7px;font:bold 40px/48px Arial,sans-serif;padding:12px 16px 12px 23px;user-select:all;-webkit-user-select:all">${otp}</td></tr></table>
<p>${paragraphs[4]}</p><p><strong>${paragraphs[5]}</strong></p>
<p style="font-size:14px;border-top:1px solid #cda6d6;padding-top:16px">${paragraphs[6].replace("\n\n", "<br><br>")}</p>
<p class="title" style="font:italic 20px Georgia,serif;color:#6c2f78">With love,<br>The Fairy Post</p>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`,
  };
}

export function notificationEmail(r, origin) {
  const label = {
    confirmed: "New RSVP",
    updated: "Updated RSVP",
    declined: "Declined invitation",
  }[r.type];
  const subject = label + " — " + r.name;
  const when =
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Lagos",
      dateStyle: "long",
      timeStyle: "medium",
    }).format(r.at) + " WAT";
  const lines = [
    "The Fairy Post",
    r.type === "confirmed"
      ? "A new guest has confirmed their attendance."
      : r.type === "declined"
        ? "A guest has declined the invitation."
        : "A guest has updated their RSVP.",
    "Guest: " + r.name,
    "Family Number: " + r.no,
    "Adults: " + r.adults,
    "Children: " + r.children,
    "Total Attending: " + (r.adults + r.children),
    "Verification Method: " + (r.method === "email" ? "Email" : "WhatsApp"),
    "Registration Time: " + when,
  ];
  const href = new URL("/family", origin).href;
  return {
    subject,
    text: lines.join("\n") + "\n\nOpen Family Dashboard: " + href,
    html:
      '<div style="font:16px/1.5 Arial;color:#45254f">' +
      lines.map((x) => "<p>" + escapeHtml(x) + "</p>").join("") +
      '<a href="' +
      escapeHtml(href) +
      '">Open Family Dashboard</a></div>',
  };
}
