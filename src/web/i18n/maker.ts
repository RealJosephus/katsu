import type { MakerCategory, MakerControl, MakerPage } from '../legacy/maker/pages'

export interface MakerMessages {
  readonly language: string
  readonly menu: Record<MakerCategory | MakerPage, string>
  readonly shape: Record<MakerControl, string>
  readonly reset: string
  readonly percentage: (shape: string) => string
}

export const englishMaker: MakerMessages = {
  language: 'en',
  menu: {
    face: 'Face',
    body: 'Body',
    ears: 'Ears',
    chin: 'Chin',
    upper: 'Upper body',
    lower: 'Lower body',
    arms: 'Arms',
    legs: 'Legs',
  },
  shape: {
    f47: 'Ear size',
    f48: 'Ear angle (Y axis)',
    f49: 'Ear angle (Z axis)',
    f50: 'Upper ear shape',
    f51: 'Lower ear shape',
    f6: 'Lower jaw height',
    f7: 'Lower jaw depth',
    f8: 'Chin height',
    f9: 'Chin width',
    f10: 'Chin depth',
    f11: 'Chin tip height',
    f12: 'Chin tip depth',
    f13: 'Chin tip width',
    b2: 'Neck width',
    b3: 'Neck depth',
    b14: 'Shoulder torso width',
    b15: 'Shoulder torso depth',
    b16: 'Upper torso width',
    b17: 'Upper torso depth',
    b18: 'Lower torso width',
    b19: 'Lower torso depth',
    b20: 'Waist height',
    b21: 'Abdomen',
    b22: 'Upper waist width',
    b23: 'Upper waist depth',
    b24: 'Lower waist width',
    b25: 'Lower waist depth',
    b26: 'Hip size',
    b27: 'Hip angle',
    b28: 'Upper thigh width',
    b29: 'Upper thigh depth',
    b30: 'Lower thigh width',
    b31: 'Lower thigh depth',
    b32: 'Below-knee width',
    b33: 'Below-knee depth',
    b34: 'Calf size',
    b35: 'Ankle width',
    b36: 'Ankle depth',
    b37: 'Shoulder width',
    b38: 'Shoulder depth',
    b39: 'Upper arm width',
    b40: 'Upper arm depth',
    b41: 'Elbow width',
    b42: 'Elbow depth',
    b43: 'Forearm size',
  },
  reset: 'Reset',
  percentage: (name) => name + ' (%)',
}
