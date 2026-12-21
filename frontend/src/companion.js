// 房间里的自主动作。只用经过的时间，不读取或产生任何健康事件。
const routine = [[23,'upright'],[30,'desk_hunch'],[42,'upright'],[50,'slouch'],
  [75,'upright'],[81,'unknown'],[93,'upright'],[100,'away'],[112,'upright']];
export function activityAt(seconds) {
  return routine.find(([end])=>seconds % 112 < end)[1];
}

// 提醒音默认关闭，只有用户点开音效后才创建音频上下文。
export function roomAudio() {
  let audio, enabled = false;
  function play(kind) {
    if (!enabled || audio?.state !== 'running') return;
    const notes = {water:[587,880],standup:[392,523,659],plant:[523,659,784],drink:[784,587]};
    (notes[kind] ?? [440]).forEach((frequency,i)=>{
      const start=audio.currentTime+i*.13;
      const oscillator=audio.createOscillator();
      const gain=audio.createGain();
      oscillator.frequency.value=frequency;
      gain.gain.setValueAtTime(0,start);
      gain.gain.linearRampToValueAtTime(.045,start+.012);
      gain.gain.exponentialRampToValueAtTime(.0001,start+.55);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(start);
      oscillator.stop(start+.56);
    });
  }
  return {
    play,
    async toggle() {
      if (enabled) return enabled=false;
      audio ??= new AudioContext();
      await audio.resume();
      enabled=true;
      play('plant');
      return enabled;
    }
  };
}
