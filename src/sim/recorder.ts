export interface Sample {
  t: number; // epoch ms
  d: number; // m
  ele: number;
  power: number;
  cadence: number;
  hr?: number;
  speed: number; // m/s
  lat?: number;
  lon?: number;
}

export class Recorder {
  samples: Sample[] = [];
  push(s: Sample) { this.samples.push(s); }

  summary() {
    const s = this.samples;
    const n = s.length || 1;
    const avg = (f: (x: Sample) => number) => s.reduce((a, x) => a + f(x), 0) / n;
    // Normalized Power: média móvel de 30 s, ^4
    let np = 0;
    if (s.length >= 30) {
      let acc = 0;
      let cnt = 0;
      for (let i = 29; i < s.length; i++) {
        let w = 0;
        for (let j = i - 29; j <= i; j++) w += s[j].power;
        acc += (w / 30) ** 4;
        cnt++;
      }
      np = (acc / cnt) ** 0.25;
    }
    let ascent = 0;
    for (let i = 1; i < s.length; i++) ascent += Math.max(0, s[i].ele - s[i - 1].ele);
    const hrs = s.filter((x) => x.hr).map((x) => x.hr!);
    return {
      seconds: s.length,
      distance: s.length ? s[s.length - 1].d - s[0].d : 0,
      avgPower: avg((x) => x.power),
      maxPower: Math.max(0, ...s.map((x) => x.power)),
      np,
      avgSpeed: avg((x) => x.speed),
      avgCadence: avg((x) => x.cadence),
      avgHr: hrs.length ? hrs.reduce((a, b) => a + b, 0) / hrs.length : undefined,
      ascent,
      kj: s.reduce((a, x) => a + x.power, 0) / 1000,
    };
  }

  /** TCX com potência, cadência e FC — importável no Strava, TrainingPeaks, Garmin Connect, intervals.icu. */
  toTcx(name: string): string {
    const s = this.samples;
    if (!s.length) return '';
    const sum = this.summary();
    const iso = (t: number) => new Date(t).toISOString();
    const pts = s
      .map((x) => {
        const pos = x.lat !== undefined && x.lon !== undefined
          ? `<Position><LatitudeDegrees>${x.lat.toFixed(7)}</LatitudeDegrees><LongitudeDegrees>${x.lon.toFixed(7)}</LongitudeDegrees></Position>`
          : '';
        const hr = x.hr ? `<HeartRateBpm><Value>${Math.round(x.hr)}</Value></HeartRateBpm>` : '';
        return `<Trackpoint><Time>${iso(x.t)}</Time>${pos}<AltitudeMeters>${x.ele.toFixed(1)}</AltitudeMeters><DistanceMeters>${(x.d - s[0].d).toFixed(1)}</DistanceMeters>${hr}<Cadence>${Math.round(x.cadence)}</Cadence><Extensions><ns3:TPX><ns3:Speed>${x.speed.toFixed(2)}</ns3:Speed><ns3:Watts>${Math.round(x.power)}</ns3:Watts></ns3:TPX></Extensions></Trackpoint>`;
      })
      .join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2">
<Activities><Activity Sport="Biking"><Id>${iso(s[0].t)}</Id>
<Lap StartTime="${iso(s[0].t)}"><TotalTimeSeconds>${sum.seconds}</TotalTimeSeconds><DistanceMeters>${sum.distance.toFixed(1)}</DistanceMeters><Calories>${Math.round(sum.kj)}</Calories><Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod>
<Track>
${pts}
</Track></Lap>
<Notes>${name.replace(/[<&>]/g, '')} — Pedala Brasil</Notes>
</Activity></Activities></TrainingCenterDatabase>`;
  }
}
