export async function poll(ready: () => boolean) {
  while (!ready()) await new Promise((resolve) => setTimeout(resolve, 250));
}
