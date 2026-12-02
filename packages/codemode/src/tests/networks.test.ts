/**
 * Networks: every request and connection an action makes goes through
 * the network its connection names, which the host configures.
 *
 * Pinned here:
 *   - a connection that names no network goes through `internet`: the
 *     host's, or this process's own `fetch` when the host gave none;
 *   - a connection that names one gets exactly that network as
 *     `ctx.network`, and its signed requests go through its `fetch`, never
 *     the global one;
 *   - a name the host did not configure refuses the call before anything
 *     reaches any network;
 *   - plain http is sent only to this machine or through a network that
 *     secures the hop to that host: refused on the internet and wherever
 *     `secures` says no, before any byte leaves;
 *   - a host that signs requests itself hears which network the call's
 *     connection names.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { CredentialBrokerCall } from "../credentials/transport.js";
import { credentialJson, staticCredential } from "../index.js";
import { type Network, NetworkRefused } from "../network/network.js";
import type { PluginFunction } from "../plugin/api.js";
import type { ConnectionConfig } from "../plugin/types.js";
import { Codemode } from "../sdk.js";
import { stubFetch } from "./helpers/plugin.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const credential = staticCredential({
  id: "probe",
  auth: { kind: "bearer" },
  local: { secret: "token" },
  targets: (config) => ({
    api: {
      baseUrl: `${String(config.baseUrl)}api/`,
      methods: ["GET"],
    },
  }),
});

/** A plugin with one signed request and one look at its network. */
const probe: PluginFunction = (rl) => {
  rl.setName("probe");
  rl.setCredential(credential);
  rl.registerAction("get", {
    async execute(_input, ctx) {
      return credentialJson(ctx, credential, "probe", {
        target: "api",
        path: "items",
      });
    },
  });
  rl.registerAction("raw", {
    async execute(_input, ctx) {
      const res = await ctx.network?.fetch("https://example.test/raw");
      return res?.json();
    },
  });
};

/** A network that answers every request itself and records it. */
function recordingNetwork(secures?: (url: URL) => boolean) {
  const urls: string[] = [];
  const network: Network = {
    fetch: Object.assign(
      async (...[input]: Parameters<typeof fetch>) => {
        urls.push(input instanceof Request ? input.url : input.toString());
        return Response.json({ via: "network" });
      },
      { preconnect: () => {} },
    ),
    async dial() {
      throw new Error("not dialed in these tests");
    },
    ...(secures ? { secures } : {}),
  };
  return { network, urls };
}

function connection(baseUrl: string, network?: string): ConnectionConfig {
  return {
    name: "probe",
    plugin: "probe",
    config: { baseUrl, token: "t" },
    ...(network ? { network } : {}),
  };
}

function refuseGlobalFetch(): string[] {
  const urls: string[] = [];
  stubFetch(async (input) => {
    urls.push(input instanceof Request ? input.url : input.toString());
    return Response.json({ via: "global" });
  });
  return urls;
}

describe("the network a connection names", () => {
  it("is the internet when it names none: this process's own fetch", async () => {
    const global = refuseGlobalFetch();
    const rl = Codemode.create({
      plugins: [probe],
      connections: [connection("https://api.test/")],
    });
    try {
      const out = await rl.execute("return await probe.get()");
      assert.equal(out.error, undefined);
      assert.deepEqual(out.result, { via: "global" });
      assert.deepEqual(global, ["https://api.test/api/items"]);
    } finally {
      rl.dispose();
    }
  });

  it("is the host's internet network when the host configures one", async () => {
    const global = refuseGlobalFetch();
    const internet = recordingNetwork();
    const rl = Codemode.create({
      plugins: [probe],
      connections: [connection("https://api.test/")],
      networks: { internet: internet.network },
    });
    try {
      const out = await rl.execute("return await probe.get()");
      assert.deepEqual(out.result, { via: "network" });
      assert.deepEqual(internet.urls, ["https://api.test/api/items"]);
      assert.deepEqual(global, []);
    } finally {
      rl.dispose();
    }
  });

  it("carries signed and raw requests alike, never the global fetch", async () => {
    const global = refuseGlobalFetch();
    const acme = recordingNetwork();
    const rl = Codemode.create({
      plugins: [probe],
      connections: [connection("https://grafana.acme/", "acme")],
      networks: { acme: acme.network },
    });
    try {
      assert.deepEqual((await rl.execute("return await probe.get()")).result, {
        via: "network",
      });
      assert.deepEqual((await rl.execute("return await probe.raw()")).result, {
        via: "network",
      });
      assert.deepEqual(acme.urls, [
        "https://grafana.acme/api/items",
        "https://example.test/raw",
      ]);
      assert.deepEqual(global, []);
    } finally {
      rl.dispose();
    }
  });

  it("refuses a name the host did not configure, reaching nothing", async () => {
    const global = refuseGlobalFetch();
    const other = recordingNetwork();
    const rl = Codemode.create({
      plugins: [probe],
      connections: [connection("https://grafana.acme/", "acme")],
      networks: { other: other.network },
    });
    try {
      const out = await rl.execute("return await probe.get()");
      assert.match(
        out.error ?? "",
        /goes through network "acme", which this host has not configured/,
      );
      assert.deepEqual(global, []);
      assert.deepEqual(other.urls, []);
    } finally {
      rl.dispose();
    }
  });
});

describe("plain http", () => {
  it("is refused on the internet before anything is sent", async () => {
    const global = refuseGlobalFetch();
    const rl = Codemode.create({
      plugins: [probe],
      connections: [connection("http://grafana.lan:3000/")],
    });
    try {
      const out = await rl.execute("return await probe.get()");
      assert.match(
        out.error ?? "",
        /Plain http is sent only through a network/,
      );
      assert.deepEqual(global, []);
    } finally {
      rl.dispose();
    }
  });

  it("is sent to this machine, where it never leaves it", async () => {
    const global = refuseGlobalFetch();
    const rl = Codemode.create({
      plugins: [probe],
      connections: [connection("http://127.0.0.1:8931/")],
    });
    try {
      const out = await rl.execute("return await probe.get()");
      assert.equal(out.error, undefined);
      assert.deepEqual(global, ["http://127.0.0.1:8931/api/items"]);
    } finally {
      rl.dispose();
    }
  });

  it("goes through a network that secures the hop to that host", async () => {
    const tailnet = recordingNetwork(
      (url) => url.hostname === "grafana.tailnet.ts.net",
    );
    const rl = Codemode.create({
      plugins: [probe],
      connections: [connection("http://grafana.tailnet.ts.net:3000/", "ops")],
      networks: { ops: tailnet.network },
    });
    try {
      const out = await rl.execute("return await probe.get()");
      assert.equal(out.error, undefined);
      assert.deepEqual(tailnet.urls, [
        "http://grafana.tailnet.ts.net:3000/api/items",
      ]);
    } finally {
      rl.dispose();
    }
  });

  it("is refused on that network for a host it does not secure", async () => {
    const tailnet = recordingNetwork(
      (url) => url.hostname === "grafana.tailnet.ts.net",
    );
    const rl = Codemode.create({
      plugins: [probe],
      connections: [connection("http://elsewhere.example:3000/", "ops")],
      networks: { ops: tailnet.network },
    });
    try {
      const out = await rl.execute("return await probe.get()");
      assert.match(
        out.error ?? "",
        /Plain http is sent only through a network/,
      );
      assert.deepEqual(tailnet.urls, []);
    } finally {
      rl.dispose();
    }
  });
});

describe("a network's refusal", () => {
  it("reaches the caller in the network's own words, not as an unknown outcome", async () => {
    const refusing: Network = {
      fetch: Object.assign(
        async () => {
          throw new NetworkRefused(
            "Tailscale (tag:vex-ops): grafana is not a device on this tailnet",
          );
        },
        { preconnect: () => {} },
      ),
      async dial() {
        throw new NetworkRefused("not dialed");
      },
      secures: () => true,
    };
    const rl = Codemode.create({
      plugins: [probe],
      connections: [connection("http://grafana.tailnet.ts.net:3000/", "ops")],
      networks: { ops: refusing },
    });
    try {
      const out = await rl.execute("return await probe.get()");
      assert.match(out.error ?? "", /grafana is not a device on this tailnet/);
      assert.doesNotMatch(out.error ?? "", /remote outcome may be unknown/);
    } finally {
      rl.dispose();
    }
  });
});

describe("a host that signs requests itself", () => {
  it("hears the network the call's connection names", async () => {
    const calls: CredentialBrokerCall[] = [];
    const acme = recordingNetwork();
    const rl = Codemode.create({
      plugins: [probe],
      connections: [connection("https://grafana.acme/", "acme")],
      networks: { acme: acme.network },
      credentialBroker: (call) => {
        calls.push(call);
        return {
          request: async () => Response.json({ via: "broker" }),
          probe: async () => ({ outcome: "accepted", status: 200 }),
        };
      },
    });
    try {
      await rl.execute("return await probe.get()");
      assert.equal(calls.length, 1);
      assert.equal(calls[0].network, "acme");
    } finally {
      rl.dispose();
    }
  });
});
