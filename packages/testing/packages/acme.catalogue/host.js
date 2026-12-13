// Acme catalogue's host code: the one part of the package that may reach the catalogue's site.
cadflow.functions.handle('acme.catalogue.picture', async ({ url }) => {
  const answer = await cadflow.net.fetch(url, { as: 'base64' });
  if (!answer.ok) throw new Error(`The catalogue answered ${answer.status}.`);
  return answer.data;
});

// Sends a picture back to the catalogue as bytes, and reads the catalogue's quote, which is JSON.
cadflow.functions.handle('acme.catalogue.quote', async ({ url, picture }) => {
  const answer = await cadflow.net.fetch(url, { method: 'POST', headers: { 'content-type': 'image/png' }, body: picture, as: 'base64' });
  return JSON.parse(new TextDecoder().decode(Uint8Array.fromBase64(answer.data)));
});
