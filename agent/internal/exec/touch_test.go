package exec

import "testing"

// xinputLONG is a trimmed copy of `xinput list --long` from a Pardus ETAP board. Note that the
// class block of the touchscreen arrives after the "Power Button" header in the second sample:
// the parser must follow "Class originated from", not the line before it.
const xinputLONG = `⎡ Virtual core pointer                    	id=2	[master pointer  (3)]
⎜   ↳ Virtual core XTEST pointer              	id=4	[slave  pointer  (2)]
⎜   ↳ Optical TouchScreen                     	id=9	[slave  pointer  (2)]
⎣ Virtual core keyboard                   	id=3	[master keyboard (2)]
    ↳ Virtual core XTEST keyboard             	id=5	[slave  keyboard (3)]
    ↳ Power Button                            	id=8	[slave  keyboard (3)]
	Reporting 2 classes:
		Class originated from: 9. Type: XIButtonClass
		Class originated from: 9. Type: XITouchClass
			Touch mode: direct
			Max number of touches: 10
	Reporting 1 classes:
		Class originated from: 8. Type: XIKeyClass
`

func TestParseTouchDevicesUsesOriginatingID(t *testing.T) {
	got := parseTouchDevices(xinputLONG)
	if len(got) != 1 {
		t.Fatalf("expected one touch device, got %+v", got)
	}
	if got[0].ID != "9" || got[0].Name != "Optical TouchScreen" {
		t.Fatalf("wrong device: %+v", got[0])
	}
}

func TestParseTouchDevicesFallsBackToName(t *testing.T) {
	// A disabled panel can stop reporting its touch class; the name still identifies it.
	const out = `⎡ Virtual core pointer                    	id=2	[master pointer  (3)]
⎜   ↳ Virtual core XTEST pointer              	id=4	[slave  pointer  (2)]
⎜   ↳ Optical TouchScreen                     	id=9	[slave  pointer  (2)]
    ↳ Power Button                            	id=8	[slave  keyboard (3)]
`
	got := parseTouchDevices(out)
	if len(got) != 1 || got[0].ID != "9" {
		t.Fatalf("expected the touchscreen by name, got %+v", got)
	}
}

func TestParseTouchDevicesIgnoresPointerlessBoards(t *testing.T) {
	const out = `⎡ Virtual core pointer                    	id=2	[master pointer  (3)]
⎜   ↳ Virtual core XTEST pointer              	id=4	[slave  pointer  (2)]
⎜   ↳ Logitech USB Optical Mouse              	id=6	[slave  pointer  (2)]
`
	if got := parseTouchDevices(out); len(got) != 0 {
		t.Fatalf("expected no touch device, got %+v", got)
	}
}
