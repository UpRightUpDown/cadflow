import { describe, expect, it } from "vitest";
import { packagesChooseFolder } from "@cadflow/contracts/package-install";
import { commandsRun } from "@cadflow/contracts/shell";
import { Commands } from "@cadflow/runtime/commands";
import { OperationError, Operations } from "@cadflow/runtime/operations";
import { registerBrowserOperations } from "./operations.ts";

const outside = { access: "full", via: "outside" } as const;

function setUp() {
  const commands = new Commands();
  const operations = new Operations();
  registerBrowserOperations(operations, {
    commands,
    packages: { pages: {} },
    programs: { subscribe: () => () => {} },
  } as unknown as Parameters<typeof registerBrowserOperations>[1]);
  return { commands, operations };
}

describe("registerBrowserOperations", () => {
  it("answers a command's own error as failed, with its message, not as a bug in cadflow", async () => {
    const { commands, operations } = setUp();
    commands.register({
      id: "packages.addFolder",
      title: "Add a package from a folder",
      run: () => {
        throw new OperationError("invalid", "manifest.json, line 3: a comma is missing.");
      },
    });
    await expect(
      operations.call(commandsRun.name, { id: "packages.addFolder" }, outside),
    ).rejects.toMatchObject({
      code: "failed",
      message: "manifest.json, line 3: a comma is missing.",
    });
  });

  it("answers only who stopped adding a folder, not what they answered", async () => {
    const { commands, operations } = setUp();
    commands.register({
      id: "packages.addFolder",
      title: "Add a package from a folder",
      run: () => undefined,
    });
    commands.setChain(async () => ({ value: { held: true }, stoppedBy: "acme.guard" }));
    expect(await operations.call(packagesChooseFolder.name, {}, outside)).toEqual({
      stoppedBy: "acme.guard",
    });
  });

  it("keeps a refusal as a refusal, such as a command only the person may run", async () => {
    const { commands, operations } = setUp();
    commands.register({
      id: "outside.allow",
      title: "Allow the change a program asked for",
      person: true,
      run: () => {},
    });
    await expect(
      operations.call(commandsRun.name, { id: "outside.allow" }, outside),
    ).rejects.toMatchObject({ code: "not-allowed" });
    commands.register({
      id: "acme.change",
      title: "Change the model",
      run: () => {
        throw new OperationError("refused", "The person refused the change.");
      },
    });
    await expect(
      operations.call(commandsRun.name, { id: "acme.change" }, outside),
    ).rejects.toMatchObject({ code: "refused" });
  });
});
