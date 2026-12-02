import type { CodemodePluginAPI } from "@shiftlabs/codemode";

/**
 * The login a host's tailnet signs in with, kept as a connection so a
 * host stores it as it stores any other: encrypted, at a level, with who
 * connected it. It has no actions: the network it starts is the host's
 * (`tailscale()`), and what the agent calls goes through it.
 */
export default function tailnet(rl: CodemodePluginAPI) {
  rl.setName("tailnet");
  rl.setVersion("0.1.0");
  rl.setConnectionSchema({
    authKey: {
      type: "string",
      required: true,
      description:
        "A Tailscale OAuth client secret (tskey-client-…) whose only scope is creating auth keys, for the tag below. Each start joins as a new ephemeral device.",
    },
    tags: {
      type: "string",
      required: true,
      description:
        "The tag the device joins with, such as tag:vex-orders. The tailnet's access rules decide what it reaches.",
    },
    hostname: {
      type: "string",
      required: false,
      description: "The device's name on the tailnet. Default: vex-<agent id>.",
    },
    controlUrl: {
      type: "string",
      required: false,
      description:
        "The control server to sign in to, for a self-hosted Headscale tailnet. Default: Tailscale's.",
    },
    exitNode: {
      type: "string",
      required: false,
      description:
        "A device to send every non-tailnet host through, such as a phone running as an exit node, so the internet sees its address. Default: none, and only tailnet devices are reachable.",
    },
  });
}
