// MPEG-TS essentials for a relay: keep the byte stream aligned to 188-byte packets,
// remember the tables a decoder needs to start (PAT and PMT), find the places where
// a new viewer can join (video keyframes) and read the stream clock (PCR).

export const PACKET = 188
const SYNC = 0x47

/** Re-aligns an arbitrary byte stream to whole TS packets, dropping garbage between them. */
export class TsAligner {
  private rest: Buffer = Buffer.alloc(0)
  droppedBytes = 0

  /** Returns a buffer whose length is a multiple of 188 (possibly empty). */
  push(chunk: Buffer): Buffer {
    const data = this.rest.length ? Buffer.concat([this.rest, chunk]) : chunk
    const runs: Buffer[] = []
    let pos = 0
    while (pos + PACKET <= data.length) {
      // A packet start is a sync byte that is followed by another one a packet later (or by the end).
      if (data[pos] !== SYNC || (pos + PACKET < data.length && data[pos + PACKET] !== SYNC)) {
        pos++
        this.droppedBytes++
        continue
      }
      const start = pos
      while (pos + PACKET <= data.length && data[pos] === SYNC) pos += PACKET
      runs.push(data.subarray(start, pos))
    }
    this.rest = pos < data.length ? Buffer.from(data.subarray(pos)) : Buffer.alloc(0)
    if (runs.length === 1) return runs[0]
    return runs.length === 0 ? Buffer.alloc(0) : Buffer.concat(runs)
  }
}

const VIDEO_TYPES: Record<number, 'mpeg2' | 'h264' | 'hevc' | 'mpeg4'> = {
  0x01: 'mpeg2', 0x02: 'mpeg2', 0x10: 'mpeg4', 0x1b: 'h264', 0x24: 'hevc',
}

export interface TsScan {
  /** Byte offsets (multiples of 188) inside the scanned buffer where a keyframe starts. */
  keyframes: number[]
  /** Stream clock at each keyframe (the last clock value before it), in seconds, or null if none was seen yet. */
  keyframeClock: Array<number | null>
  /** Every clock stamp in the buffer: packet offset and the raw 90 kHz value. */
  clocks: Array<{ off: number; base: number }>
  /** Last stream clock seen in the buffer, in seconds, or null. */
  pcr: number | null
}

/** Follows PAT -> PMT -> video stream and reports keyframe positions and the clock. */
export class TsInspector {
  pat: Buffer | null = null
  pmt: Buffer | null = null
  pmtPid = -1
  pcrPid = -1
  videoPid = -1
  videoCodec: 'mpeg2' | 'h264' | 'hevc' | 'mpeg4' | null = null
  lastPcr: number | null = null
  private pmtPackets: Buffer[] = []
  private pmtSection: Buffer[] = []
  private pmtMissing = 0

  /** Packets a new viewer must receive before anything else. */
  header(): Buffer {
    return Buffer.concat([this.pat ?? Buffer.alloc(0), this.pmt ?? Buffer.alloc(0)])
  }

  scan(data: Buffer): TsScan {
    const keyframes: number[] = []
    const keyframeClock: Array<number | null> = []
    const clocks: Array<{ off: number; base: number }> = []
    let pcr: number | null = null
    let running = this.lastPcr
    for (let off = 0; off + PACKET <= data.length; off += PACKET) {
      if (data[off] !== SYNC) continue
      const pusi = (data[off + 1] & 0x40) !== 0
      const pid = ((data[off + 1] & 0x1f) << 8) | data[off + 2]
      const afc = (data[off + 3] >> 4) & 0x3
      let payload = off + 4
      let randomAccess = false
      if (afc & 0x2) {
        const len = data[off + 4]
        if (len > 0) {
          const flags = data[off + 5]
          randomAccess = (flags & 0x40) !== 0
          if ((flags & 0x10) !== 0 && len >= 7 && (pid === this.pcrPid || this.pcrPid === -1)) {
            const base =
              data[off + 6] * 0x2000000 + (data[off + 7] << 17) + (data[off + 8] << 9) + (data[off + 9] << 1) + (data[off + 10] >> 7)
            pcr = base / 90000
            running = pcr
            clocks.push({ off, base })
          }
        }
        payload = off + 5 + len
      }
      const hasPayload = (afc & 0x1) !== 0 && payload < off + PACKET
      if (pid === 0 && pusi && hasPayload) {
        this.readPat(data, off, payload)
      } else if (pid === this.pmtPid && hasPayload) {
        this.readPmt(data, off, payload, pusi)
      } else if (pid === this.videoPid && pusi && hasPayload) {
        if (randomAccess || this.startsKeyframe(data, payload, off + PACKET)) {
          keyframes.push(off)
          keyframeClock.push(running)
        }
      }
    }
    if (pcr !== null) this.lastPcr = pcr
    return { keyframes, keyframeClock, clocks, pcr }
  }

  private readPat(data: Buffer, off: number, payload: number): void {
    const table = payload + 1 + data[payload]
    if (table + 12 > off + PACKET || data[table] !== 0x00) return
    const sectionLength = ((data[table + 1] & 0x0f) << 8) | data[table + 2]
    const end = Math.min(table + 3 + sectionLength - 4, off + PACKET)
    for (let p = table + 8; p + 4 <= end; p += 4) {
      const program = (data[p] << 8) | data[p + 1]
      if (program === 0) continue
      const pmtPid = ((data[p + 2] & 0x1f) << 8) | data[p + 3]
      if (pmtPid !== this.pmtPid) {
        this.pmtPid = pmtPid
        this.pmt = null
        this.pmtPackets = []
        this.pmtMissing = 0
      }
      break
    }
    this.pat = Buffer.from(data.subarray(off, off + PACKET))
  }

  private readPmt(data: Buffer, off: number, payload: number, pusi: boolean): void {
    const end = off + PACKET
    if (pusi) {
      const table = payload + 1 + data[payload]
      if (table + 3 > end || data[table] !== 0x02) return
      const total = 3 + (((data[table + 1] & 0x0f) << 8) | data[table + 2])
      this.pmtPackets = [Buffer.from(data.subarray(off, end))]
      this.pmtSection = [Buffer.from(data.subarray(table, Math.min(end, table + total)))]
      this.pmtMissing = total - (end - table)
    } else if (this.pmtPackets.length > 0 && this.pmtMissing > 0) {
      // A table too long for one packet continues in the following packets of the same PID.
      this.pmtPackets.push(Buffer.from(data.subarray(off, end)))
      this.pmtSection.push(Buffer.from(data.subarray(payload, Math.min(end, payload + this.pmtMissing))))
      this.pmtMissing -= end - payload
    } else {
      return
    }
    if (this.pmtMissing <= 0) {
      this.pmt = Buffer.concat(this.pmtPackets)
      this.readStreams(Buffer.concat(this.pmtSection))
      this.pmtPackets = []
    }
  }

  private readStreams(section: Buffer): void {
    if (section.length < 16) return
    const end = section.length - 4 // CRC
    this.pcrPid = ((section[8] & 0x1f) << 8) | section[9]
    let p = 12 + (((section[10] & 0x0f) << 8) | section[11])
    while (p + 5 <= end) {
      const type = section[p]
      const pid = ((section[p + 1] & 0x1f) << 8) | section[p + 2]
      if (VIDEO_TYPES[type]) {
        this.videoPid = pid
        this.videoCodec = VIDEO_TYPES[type]
        return
      }
      p += 5 + (((section[p + 3] & 0x0f) << 8) | section[p + 4])
    }
  }

  /** Looks into the start of a video PES for a picture a decoder can start from. */
  private startsKeyframe(data: Buffer, payload: number, end: number): boolean {
    if (payload + 9 > end || data[payload] !== 0 || data[payload + 1] !== 0 || data[payload + 2] !== 1) return false
    let p = payload + 9 + data[payload + 8]
    for (; p + 4 < end; p++) {
      if (data[p] !== 0 || data[p + 1] !== 0 || data[p + 2] !== 1) continue
      const b = data[p + 3]
      if (this.videoCodec === 'h264') {
        const type = b & 0x1f
        if (type === 5 || type === 7) return true
        if (type === 1) return false
      } else if (this.videoCodec === 'hevc') {
        const type = (b >> 1) & 0x3f
        if ((type >= 16 && type <= 23) || type === 32 || type === 33) return true
        if (type <= 9) return false
      } else if (this.videoCodec === 'mpeg2') {
        if (b === 0xb3) return true
        if (b === 0x00) return false
      }
    }
    return false
  }
}
