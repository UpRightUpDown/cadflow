const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
export async function cases(answer: (value: string) => void, on: (handler: () => Promise<unknown>) => void) {
  await new Promise((resolve) => setTimeout(resolve, 400));
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(() => resolve('late'), 30));
  setTimeout(() => answer('late'), 10);
  await sleep(1);
  on(() => new Promise((resolve) => setTimeout(resolve, 200)));
}
