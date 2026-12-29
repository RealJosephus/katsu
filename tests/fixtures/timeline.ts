/** A small, self-contained Timeline sceneInfo document with two independent records. */
export function sampleTimeline(): Uint8Array<ArrayBuffer> {
  const curve =
    '<curveKeyframe time="0" value="0" inTangent="0" outTangent="1" />' +
    '<curveKeyframe time="1" value="1" inTangent="1" outTangent="0" />'
  return new TextEncoder().encode(
    '<root duration="2" blockLength="1" divisions="10" timeScale="1">' +
      '<interpolable enabled="true" owner="Timeline" id="timeScale" bgColorR="1" bgColorG="1" bgColorB="1" alias="">' +
      '<keyframe time="1" value="1">' +
      curve +
      '</keyframe>' +
      '<keyframe time="1.0000076" value="0.5">' +
      curve +
      '</keyframe>' +
      '</interpolable></root>',
  )
}
