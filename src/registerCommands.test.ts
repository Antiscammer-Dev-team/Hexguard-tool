import { describe, expect, it, vi } from "vitest";
import { REST, Routes } from "discord.js";
import { auditCommand } from "./commands.js";
import { registerCommands } from "./registerCommands.js";

describe("registerCommands", () => {
  it("registra los comandos globales y devuelve el número registrado", async () => {
    const put = vi.fn().mockResolvedValue([]);
    const rest = { put } as unknown as Pick<REST, "put">;
    const logger = { log: vi.fn(), error: vi.fn() };

    await expect(registerCommands(rest, "123", logger)).resolves.toBe(1);

    expect(put).toHaveBeenCalledWith(Routes.applicationCommands("123"), {
      body: [auditCommand.toJSON()],
    });
    expect(logger.log).toHaveBeenCalledWith("Comandos globales registrados: 1");
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("registra el error sin propagarlo", async () => {
    const failure = new Error("Discord API unavailable");
    const put = vi.fn().mockRejectedValue(failure);
    const rest = { put } as unknown as Pick<REST, "put">;
    const logger = { log: vi.fn(), error: vi.fn() };

    await expect(registerCommands(rest, "123", logger)).resolves.toBeNull();
    expect(logger.error).toHaveBeenCalledWith(
      "Error al registrar los comandos globales:",
      failure,
    );
  });
});
