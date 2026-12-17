// Older letters used a fragment on the root URL.
function followLetter() {
  const match = /^#letter\/([a-f0-9]{36})$/.exec(location.hash);
  if (match) location.replace("/invite/" + match[1]);
  else if (/^#letter(?:\/|$)/.test(location.hash)) location.replace("/invite");
}
addEventListener("hashchange", followLetter);
followLetter();
