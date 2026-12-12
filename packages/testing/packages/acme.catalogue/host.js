// Acme catalogue's host code: the one part of the package that may reach the catalogue's site.
cadflow.functions.handle('acme.catalogue.picture', async ({ url }) => {
  const answer = await cadflow.net.fetch(url, { answerAs: 'base64' });
  if (!answer.ok) throw new Error(`The catalogue answered ${answer.status}.`);
  return answer.text;
});
