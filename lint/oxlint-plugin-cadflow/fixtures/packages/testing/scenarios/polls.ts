export async function poll(ready: () => boolean) {
  while (!ready()) await new Promise((resolve) => setTimeout(resolve, 250));
}
const page = { evaluate: (code: string) => code };
page.evaluate('await new Promise((r) => setTimeout(r, 500)); return null;');
const settle = (ms: number) => `await new Promise((done) => setTimeout(done, ${ms}));`;
page.evaluate(settle(2000));
page.evaluate('return document.title;');
