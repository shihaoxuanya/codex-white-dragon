"""Render the 17.60-second ECLIPSE cue for the white dragon. Python 3 + NumPy."""
from pathlib import Path
import math
import wave
import numpy as np

FS = 44100
LEN = round(FS * 17.60)
ROOT = Path(__file__).resolve().parents[2]
R = np.random.default_rng(87147)
tau = 2 * np.pi
sine = np.sin
rand = R.uniform


def time(d):
    return np.arange(round(FS*d)) / FS


def pitch(midi):
    return 440 * 2**((midi-69)/12)


def smooth(x):
    a = np.clip(x, 0, 1)
    return a*a*(3-2*a)


def envelope(t, attack=.002, release=.02):
    return smooth(t/attack) * smooth((t[-1]-t)/release)


def curve(t, pairs):
    return np.interp(t, *zip(*pairs))


def norm(x):
    return x / max(1e-12, np.sqrt(np.mean(x*x)))


def pow2(n):
    return 1 << (n-1).bit_length()


def filtered(x, low, high, roll=3):
    n = pow2(len(x))
    f = np.fft.rfftfreq(n, 1/FS)
    filt = ((1+(low/np.maximum(f,.001))**(2*roll)) * (1+(f/high)**(2*roll)))**-.5
    return np.fft.irfft(np.fft.rfft(x,n)*filt,n)[:len(x)]


def noise(t, low, high, roll=3):
    return norm(filtered(R.standard_normal(t.shape),low,high,roll))


tracks = {}
verb = np.zeros((LEN,2))


def play(group, start, x, pan=0, send=.35):
    i = round(start*FS)
    n = min(len(x), LEN-i)
    if n<=0:
        return
    if group not in tracks:
        tracks[group] = np.zeros((LEN,2))
    if not np.isscalar(pan):
        pan = pan[:n]
    lr = np.column_stack((x[:n]*np.sqrt(1-pan), x[:n]*np.sqrt(1+pan)))
    tracks[group][i:i+n] += lr
    verb[i:i+n] += lr*send


def mallet(at, key, vol, pan=0, bell=.35, sustain=1., send=.66):
    """Struck duplex strings, fused glass partials and the felt transient."""
    f = pitch(key)
    t = time(3.6*sustain)
    x = np.zeros_like(t)
    stretch = 0.00012*2**((key-70)/18)
    for h,g in enumerate((.94,.58,.31,.18,.09,.135,.052,.068,.033,.014),1):
        part = f*h*np.sqrt((1+stretch*h*h)/(1+stretch))
        if part>13500:
            break
        phase = tau*part*(t + .00002*(1-np.exp(-70*t)))
        period = R.normal(.00088,.00014)
        q = (.73*sine(phase) + .33*sine(phase*(1+period)+.32)
             + .24*sine(phase*(1-period*.77)-.32))
        dec = (1.25+h**1.2*.69)*(f/525)**.44/sustain
        x += q*g*np.exp(-dec*t)*(1-.38*bell)
    # Inharmonic glass modes decay faster than the pitched body of the note.
    for ratio, g, life in ((1,.7,.56),(2.03,.23,.29),(2.762,.24,.17),
                            (4.91,.15,.137),(6.81,.084,.11),(9.33,.073,.072)):
        if ratio*f<15000:
            x += bell*g*sine(tau*ratio*f*t+.2)*np.exp(-t/(life*sustain))
    tt = t[:round(.11*FS)]
    x[:len(tt)] += (.21*noise(tt,285,2450)+.085*noise(tt,1700,8500))*np.exp(-tt/.012)
    x *= envelope(t,.0024,.14)
    play("keys",at,vol*x,pan,send)


def spark(at, key, vol, pan, length=.5):
    t = time(length)
    f = pitch(key)
    vib = t+.00062*(1-np.exp(-82*t))
    x = (sine(tau*f*vib)+.48*sine(tau*f*1.998*vib)*np.exp(-t*20)
         +.27*sine(tau*f*3.14*vib)*np.exp(-t*35))
    x *= np.exp(-t*5.1/length)*envelope(t,.0025,.04)
    play("spark",at,x*vol,pan,.92)


def ensemble(at, keys, vol, length, attack, release, kind="strings", swell=.25):
    """Cloud of independent partials with formant shaping and slow bow movement."""
    t = time(length)
    e = envelope(t,attack,release)*(1-swell*(1-t/t[-1]))
    n = pow2(len(t)+int(FS))
    for j,m in enumerate(keys):
        f = pitch(m)
        if kind=="choir":
            def spectrum(hz):
                return (.12 + 1.21*np.exp(-((hz-570)/190)**2) + .75*np.exp(-((hz-1040)/210)**2)
                        +.61*np.exp(-((hz-2580)/355)**2)) / (hz/f)**1.12
            detune = .010
            send = .81
        elif kind=="brass":
            def spectrum(hz):
                return (.64+1.7*np.exp(-((hz-420)/220)**2) +.34*np.exp(-((hz-1110)/340)**2))/(hz/f)**1.05
            detune = .0042
            send = .38
        elif kind=="strings":
            def spectrum(hz):
                return (.65 + .54*np.exp(-((hz-520)/260)**2) + .8*np.exp(-((hz-1180)/475)**2)
                        + .72*np.exp(-((hz-2300)/520)**2)) / (hz/f)**1.02
            detune = .0072
            send = .48
        else:
            raise ValueError(kind)
        pos = (-.45+j*.9/max(1,len(keys)-1))*(-1 if kind=="strings" else 1)
        for side in (-1,1):
            spec = np.zeros(n//2+1,dtype=complex)
            for h in range(1,min(45,int(6050/f))):
                hz = h*f
                p = hz*(1+side*.0008)*n/FS
                width = max(detune*p,1.45*n/FS)
                k = np.arange(int(p-4*width),int(p+4*width)+1)
                profile = np.exp(-.5*((k-p)/width)**2)
                spec[k] += spectrum(hz)*profile/np.sqrt(width)*np.exp(1j*rand(-np.pi,np.pi,len(k)))
            x = np.fft.irfft(spec,n)[:len(t)]
            x = norm(x)
            x *= (1+.08*sine(t*rand(9,13)+rand(0,tau))+.033*sine(t*rand(32,36)+rand(0,tau)))
            play(kind,at,x*e*(vol*.70/math.sqrt(len(keys))),pos+side*.46,send)


def sustain(at,key,vol,duration,attack=.04,release=.31):
    """A compact centered low end for laptops and full-range systems."""
    t = time(duration)
    phase = tau*pitch(key)*(t+.00015*(1-np.exp(-55*t)))
    wavelet = (sine(phase)+.44*sine(2*phase+.32)+.31*sine(3*phase+.2)+.16*sine(4*phase+.15)+.11*sine(5*phase))
    play('bass',at,vol*wavelet*envelope(t,attack,release),0,.09)


def drum(at,key,vol,size=1.,pan=0):
    """Tuned skin, low pressure wave and two delayed slaps in the room."""
    t = time(2.0*size)
    f = pitch(key)
    p = tau*(f*t+3.41*(1-np.exp(-t/.032))+1.16*(1-np.exp(-t/.004)))
    x = sine(p)*np.exp(-3.9*t/size)
    for h,g,l in ((1.54,.31,.18),(2.16,.32,.176),(2.94,.23,.145),(3.61,.17,.095),(5.3,.126,.117)):
        x += g*sine(h*p+.25)*np.exp(-t/(l*size))
    x += .26*noise(t,75,300)*np.exp(-t/(.24*size))+.16*noise(t,380,2800)*np.exp(-t/.039)
    x *= envelope(t,.002,.04)
    play('hits',at,vol*x,pan,.26)
    for d,p in ((.036,.45),(.071,-.55)):
        play('hits',at+d,vol*.16*x,p,.38)


def rush(start, peak, end, vol, low, high, pan1, pan2, shape=2):
    """Swept bands trail the movement, widening and brightening at the apex."""
    t = time(end-start)
    pos = (t-(peak-start))
    w = np.where(pos<0, pos/(peak-start), pos/(end-peak))
    speed = np.maximum(0,1-np.abs(w))**shape
    p = pan1+(pan2-pan1)*smooth(.5+w*1.12)
    for s in (-1,1):
        x = np.zeros_like(t)
        for k in range(5):
            a = (high/low)**.25
            y = noise(t,low*a**k*.78,low*a**k*1.25)
            x += y*(.93**k)*(.26*speed+.74*speed**(1+k*.52))
        x *= (1+.15*sine(21*t+s+.92*sine(13*t))) * envelope(t,.02,.035)
        play("air",start,x*vol*.34,p*.8+s*.19,.44)


def cry(start):
    """Formant layers dip in pitch as the dragon flies past the listener."""
    t = time(2.86)
    base = curve(t,[(0,86),(.39,113),(.83,121),(1.25,114),(1.69,83),(2.23,71),(2.86,66)])
    freq = base*(1+.017*sine(27*t+.57*sine(13*t))+.008*noise(t,6,35))
    phase = tau*np.cumsum(freq)/FS
    x = sum((sine(phase*(h+.004*sine(h*2.9*t))+rand(0,tau))*(.33+.79*np.exp(-((h*freq-430)/130)**2)
                       +.86*np.exp(-((h*freq-1460)/280)**2))/h**.75 for h in range(1,24)))
    x = norm(np.tanh(1.8*x))*(.88+.08*noise(t,14,50)+.12*noise(t,80,210))
    x += .49*noise(t,155,450)
    p = -.7+1.33*smooth((t-.69)/1.53)
    play("call",start,.037*x*envelope(t,1.02,1.91),p,.62)


def ice(at,vol,pan=0):
    for s in (-1,1):
        t=time(1.34)
        crack = noise(t,2670,11900)*np.exp(-t/.039)
        tail = noise(t,4300,12500)*np.exp(-t/.34)
        body = noise(t,430,1850)*np.exp(-t/.12)
        x=(.62*crack+.22*tail+.58*body)*envelope(t,.001,.125)
        play("ice",at,.72*vol*x,pan+s*.43,.53)
    for _ in range(24):
        t = time(.164)
        f = rand(1600,5700)
        x = (sine(tau*f*t)+.38*sine(tau*f*1.767*t)) * np.exp(-t/rand(.005,.027))
        play("ice",at+rand(.02,.69)**2,.09*vol*x*envelope(t,.001,.01),rand(-.95,.95),.85)


def halo(start, end, chord, vol):
    t = time(end-start)
    for i,key in enumerate(chord):
        x = np.zeros_like(t)
        for part in [1,2.002]:
            f = pitch(key)*part
            phase = tau*f*(t + .00062*sine(8*t+i*3)+.00031*sine(17*t+i))
            x += sine(phase)/part
        y = x*np.exp((t-t[-1])*2.56)*envelope(t,.105,.055)
        play("reversal",start,vol*y,rand(-.65,.65),.4)


def arpeggio(start,span,notes,vol,reverse_pan=False,accel=1.):
    for i, note in enumerate(notes):
        a = i/(len(notes)-1)
        pos = 1-(1-a)**accel
        pan = (.64-1.28*a) * (1 if reverse_pan else -1)
        mallet(start+span*pos,note,vol*rand(.73,1),pan,.57,.57,.51)


# The first point of light. Let the F#–C#–B motif hang in the air.
# Onsets and orchestral phrases follow the new cuts. All pitches, drum
# transients and short glass attacks run on their own acoustic clocks.
ensemble(.014,[47,54,59,62,66,73],.036,4.285,1.075,1.14,'strings',.24)
sustain(.115,35,.048,3.87,.99,1.03)
rush(.003,.373,2.782,.028,420,6900,.22,-.45)
mallet(.244,66,.092,-.12,.21,1.53)
mallet(.270,78,.084,.07,.65,1.35)
spark(.335,90,.022,.3,.78)
mallet(1.471,85,.065,.16,.47,1.12)
mallet(2.05,83,.089,-.08,.53,1.37)
spark(2.231,95,.019,-.51,.42)
for i,k in enumerate([78,85,83]):
    spark(2.46+.213*i,k,.017-i*.003,.62-i*.51,.86)
halo(1.849,3.67,[54,62,66,71,78],.024)
rush(1.462,3.677,4.534,.068,92,5200,-.67,.58)

# Through the clouds at 3.70 and 5.25. Gmaj9, Asus4, A.
drum(3.68,31,.248,1.25)
sustain(3.678,31,.094,1.83,.062,.29)
ensemble(3.607,[43,50,55,59,62,66,69],.076,2.086,.341,.469,'strings')
ensemble(3.579,[43,50,59],.035,2.117,.385,.612,'brass')
mallet(3.714,74,.101,-.18,.17,1.21)
arpeggio(4.078,.964,[55,62,66,69,74,78],.042)
cry(3.622)
rush(3.882,5.181,6.267,.059,95,3600,-.93,.87,1.47)
drum(4.982,43,.079,.61,-.32)
drum(5.238,33,.197,.93)
ensemble(5.075,[45,52,57,62,64,69,76],.072,1.247,.361,.383)
ensemble(5.753,[45,52,57,61,64,69,76],.076,1.151,.227,.325)
sustain(5.178,33,.113,1.661,.161,.268)
mallet(5.25,76,.095,.16,.21,1.12)
drum(5.954,40,.116,.76,.09)
drum(6.389,45,.084,.4,-.19)
rush(5.258,6.518,7.269,.08,175,6950,.92,-.72,2.82)
halo(5.663,6.614,[57,64,69,76],.025)

# Iris at 6.65. A heartbeat, an upward curve, then a breath of silence.
ice(6.62,.085)
drum(6.644,30,.142,.86)
mallet(6.648,78,.129,.04,.78,1.25)
spark(6.691,90,.038,.24,.79)
ensemble(6.65,[42,54,59,62,66,73],.047,2.424,.844,.272,'choir')
drum(7.538,35,.116,.58)
drum(7.795,42,.073,.46)
arpeggio(7.331,1.565,[54,59,62,66,71,73,78,83,85,90],.051,True,1.38)
halo(7.163,8.993,[47,54,59,62,66,71,73],.045)
rush(6.857,8.931,9.056,.106,82,8100,-.52,.02,2.3)

# 9.40 daybreak. Spread the opening motif across the sustained D(add9).
drum(9.395,26,.319,1.35)
drum(9.456,38,.169,1.09,.11)
ice(9.403,.124)
rush(9.305,9.513,12.31,.074,120,6400,.07,-.63,2.41)
sustain(9.396,38,.144,2.688,.111,.47)
ensemble(9.362,[38,45,50,57],.079,2.851,.221,.645,"brass",-.21)
ensemble(9.363,[50,57,62,66,69,74,76,78],.103,2.868,.211,.589,"strings",-.15)
ensemble(9.365,[57,62,66,69,74],.076,3.058,.567,.741,"choir")
mallet(9.425,66,.161,-.19,.23,1.39)
mallet(9.469,78,.15,.11,.55,1.39)
arpeggio(9.461,.953,[50,57,62,64,69,74,78,81],.062)
mallet(10.50,85,.104,.13,.43,1.21)
mallet(11.129,83,.119,-.14,.45,1.36)

# 11.72 Gmaj9. 12.57 the suspended voices open into A.
drum(11.692,31,.157,.94)
ensemble(11.493,[43,50,59,62,66,69,74],.093,1.76,.341,.47)
ensemble(11.502,[55,59,62,69],.06,1.814,.375,.47,'choir')
sustain(11.65,31,.127,1.42,.113,.308)
mallet(11.723,81,.13,.045,.43,1.32)
mallet(12.276,78,.076,.18,.42,1.31)
ensemble(12.599,[45,52,57,61,64,69,76],.084,1.521,.292,.38)
sustain(12.774,33,.106,1.27,.13,.25)
mallet(12.803,76,.112,-.11,.23,1.15)
halo(12.357,13.822,[52,57,64,69,76],.024)
rush(12.312,13.759,14.465,.042,380,6550,-.63,.52)

# 13.85 title. D(add9) resolves into individual glints and the hall tail.
drum(13.84,38,.128,1.01)
ensemble(13.706,[50,57,62,66,69,76],.055,3.097,.279,1.962,"strings",-.17)
ensemble(13.771,[50,57,62,66,69],.039,3.044,.308,1.787,"choir",-.13)
sustain(13.814,38,.077,2.542,.167,1.867)
ice(13.85,.046)
mallet(13.84,50,.082,-.14,.16,1.44)
mallet(13.851,62,.094,.09,.19,1.82)
mallet(13.865,74,.126,-.04,.54,1.59)
spark(13.886,86,.041,.13,1.03)
arpeggio(13.903,.695,[57,62,66,69,76,78],.035,True)
for pos, key, gain, p in [(14.487,90,.018,-.61),(14.743,93,.013,-.27),
                          (15.178,98,.017,.12),(15.735,90,.008,.61)]:
    spark(pos,key,gain,p,1.03)


def hall():
    """Stereo concert space with sparse first reflections, darkening late field."""
    t = time(3.75)
    n = pow2(LEN+len(t))
    out = np.zeros_like(verb)
    for s in (0,1):
        x = .81*verb[:,s]+.34*verb[:,1-s]
        ir = (noise(t,210,4100)*np.exp(-t/.428)
              +.48*noise(t,145,1120)*np.exp(-t/.55)
              +noise(t,2800,10800)*np.exp(-t/.223))
        ir *= smooth((t-.028)/.069)
        ir = ir/np.linalg.norm(ir)*.454
        for delay in (.021,.032,.044,.057,.087,.113):
            ir[round(FS*(delay+rand(-.0028,.0028)))] += R.choice([-1,1])*.185
        out[:,s] = np.fft.irfft(np.fft.rfft(ir,n)*np.fft.rfft(x,n),n)[:LEN]
    return out


def master():
    t = np.arange(LEN)/FS
    tracks["room"] = hall()*.53
    signal = sum(tracks.values())
    signal *= (1-.955*smooth((t-8.929)/.148)*(1-smooth((t-9.305)/.119)))[:,None]
    signal *= envelope(t,.02,1.46)[:,None]
    for ch in (0,1):
        signal[:,ch] = filtered(signal[:,ch],31,15750)
    # Level by a linked pre-attack and release envelope; modest, soft peak guard.
    rms = np.sqrt((signal**2).reshape(-1,441*2).mean(axis=1))
    gain = np.maximum((rms/.225)**.5,1)
    for j in range(len(gain)-2,-1,-1):
        gain[j] = max(gain[j],.79*gain[j+1]+.21)
    for j in range(1,len(gain)):
        gain[j] = max(gain[j],.95*gain[j-1]+.05)
    signal /= np.interp(t,np.arange(len(gain))*.01+.005,gain)[:,None]
    signal *= 1.06
    signal = .888*np.tanh(signal/.888)
    print("Bus levels, RMS dB and peak dB")
    for name,stem in (list(tracks.items())+[('mix',signal)]):
        print(f"{name:12} {10*np.log10((stem**2).mean()):6.1f} {20*np.log10(abs(stem).max()):6.1f}")
    print("Left-right correlation",round(np.corrcoef(signal.T)[0,1],3))
    for k in range(0,LEN,FS//2):
        x=signal[k:k+FS//2]
        print(f"{k/FS:5.2f}s RMS {10*np.log10((x*x).mean()):6.1f} peak {20*np.log10(abs(x).max()):6.1f}")
    out = ROOT/"score.wav"
    # Fade the dither itself into exact digital silence before the silent loop.
    silence = smooth((17.48-t)/.24)[:,None]
    pcm = np.rint((signal*32767 + R.triangular(-1,0,1,signal.shape))*silence).astype("<i2")
    assert not np.any(pcm[-round(.12*FS):])
    with wave.open(str(out),"wb") as file:
        file.setparams((2,2,FS,LEN,"NONE","not compressed"))
        file.writeframes(pcm.tobytes())
    print(out,out.stat().st_size)


if __name__=="__main__":
    master()
