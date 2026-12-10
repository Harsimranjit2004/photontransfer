import { createSender, Receiver, Rng, type ReceivedFile, type ReceiverOptions, type Sender, type SenderOptions } from "@photon/core";

export const bytes = (n: number, seed = 1): Uint8Array => new Rng(seed).bytes(n);

export const BASE: SenderOptions = { name: "test.bin", symbolSize: 200, maxPacketBytes: 600, compression: "none" };

/** Drive a sender into a receiver, dropping frames for which `keep` returns false. */
export async function transfer(
  file: Uint8Array,
  opts: Partial<SenderOptions> = {},
  keep: (n: number) => boolean = () => true,
  rxOpts: ReceiverOptions = {},
  maxFrames = 200_000,
): Promise<{ sender: Sender; receiver: Receiver; frames: number; file: ReceivedFile | null }> {
  const sender = await createSender(file, { ...BASE, ...opts });
  const receiver = new Receiver(rxOpts);
  let n = 0;
  while (!receiver.assembled && n < maxFrames) {
    const f = sender.frame(n);
    if (keep(n)) receiver.push(f.bytes);
    n++;
  }
  if (!receiver.assembled) return { sender, receiver, frames: n, file: null };
  if (receiver.status.encrypted) await receiver.unlock(opts.password ?? "");
  return { sender, receiver, frames: n, file: await receiver.finalize() };
}
