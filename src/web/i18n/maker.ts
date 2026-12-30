import { browPatterns, eyePatterns, mouthPatterns } from '../../formats/kk/patterns'
import { lookLabels } from '../../formats/kk/tracking'
import { pupilLabels } from '../../formats/kk/labels'
import type { MakerCategory, MakerControl, MakerPage } from '../legacy/maker/pages'

export interface MakerMessages {
  readonly language: string
  readonly menu: Record<MakerCategory | MakerPage, string>
  readonly shape: Record<MakerControl, string>
  readonly slots: {
    readonly title: string
    readonly saveMark: string
    readonly fewer: string
    readonly more: string
    readonly save: (slot: number) => string
    readonly load: (slot: number) => string
  }
  readonly display: Record<'title' | 'background' | 'previous' | 'next' | 'empty', string>
  readonly patterns: Record<
    'browPattern' | 'eyePattern' | 'mouthPattern' | 'eyesLook' | 'neckLook',
    {
      readonly title: string
      readonly choices: readonly string[]
      readonly previous: string
      readonly next: string
    }
  >
  readonly expression: Record<'eyes' | 'mouth' | 'noBlink' | 'eyesRate' | 'neckRate', string>
  readonly foreground: {
    readonly eyes: string
    readonly brows: string
    readonly choices: readonly [string, string, string]
  }
  readonly summary: string
  readonly presets: Record<'minimum' | 'defaults' | 'maximum', string>
  readonly reset: string
  readonly percentage: (shape: string) => string
}

export const englishMaker: MakerMessages = {
  language: 'en',
  menu: {
    face: 'Face',
    body: 'Body',
    faceShapes: 'All shapes',
    bodyShapes: 'All shapes',
    ears: 'Ears',
    chin: 'Chin',
    cheeks: 'Cheeks',
    eyebrows: 'Eyebrows',
    eyeShape: 'Eye shape',
    eyes: 'Eyes',
    upper: 'Upper body',
    lower: 'Lower body',
    arms: 'Arms',
    legs: 'Legs',
  },
  slots: {
    title: 'MakerCam',
    saveMark: 'S',
    fewer: 'Remove camera slot',
    more: 'Add camera slot',
    save: (slot) => 'Save camera ' + slot,
    load: (slot) => 'Load camera ' + slot,
  },
  patterns: {
    browPattern: {
      title: 'Eyebrow pattern',
      choices: browPatterns,
      previous: 'Previous eyebrow pattern',
      next: 'Next eyebrow pattern',
    },
    eyePattern: {
      title: 'Eye pattern',
      choices: eyePatterns,
      previous: 'Previous eye pattern',
      next: 'Next eye pattern',
    },
    mouthPattern: {
      title: 'Mouth pattern',
      choices: mouthPatterns,
      previous: 'Previous mouth pattern',
      next: 'Next mouth pattern',
    },
    eyesLook: {
      title: 'Gaze',
      choices: lookLabels.eyes,
      previous: 'Previous gaze',
      next: 'Next gaze',
    },
    neckLook: {
      title: 'Head direction',
      choices: lookLabels.neck,
      previous: 'Previous head direction',
      next: 'Next head direction',
    },
  },
  expression: {
    eyes: 'Eye openness',
    mouth: 'Mouth openness',
    noBlink: 'No blinking',
    eyesRate: 'Gaze amount',
    neckRate: 'Head turn amount',
  },
  foreground: {
    eyes: 'Eyes in front of hair',
    brows: 'Brows in front of hair',
    choices: ['Use configuration', 'Off', 'On'],
  },
  display: {
    title: 'Preview controls',
    background: 'Background type',
    previous: 'Previous background',
    next: 'Next background',
    empty: 'No files',
  },
  summary: '※ All shape adjustments are collected here.',
  presets: { minimum: 'Minimum', defaults: 'Default', maximum: 'Maximum' },
  shape: {
    ...pupilLabels,
    'face.cheekGlossPower': 'Cheek gloss',
    'body.bustSoftness': 'Bust softness',
    'body.bustWeight': 'Bust weight',
    'body.areolaSize': 'Areola size',
    b0: 'Height',
    b1: 'Head size',
    b4: 'Bust size',
    b5: 'Bust height',
    b6: 'Bust pitch',
    b7: 'Bust separation',
    b8: 'Bust angle',
    b9: 'Bust sharpness',
    b10: 'Bust shape',
    b11: 'Areola projection',
    b12: 'Nipple thickness',
    b13: 'Nipple height',
    f0: 'Face width',
    f1: 'Upper face depth',
    f2: 'Upper face height',
    f3: 'Upper face size',
    f4: 'Lower face depth',
    f5: 'Lower face width',
    f14: 'Cheekbone width',
    f15: 'Cheekbone depth',
    f16: 'Cheek width',
    f17: 'Cheek depth',
    f18: 'Cheek height',
    f19: 'Eyebrow height',
    f20: 'Eyebrow spacing',
    f21: 'Eyebrow angle',
    f22: 'Inner eyebrow shape',
    f23: 'Outer eyebrow shape',
    f24: 'Upper eyelid 1',
    f25: 'Upper eyelid 2',
    f26: 'Upper eyelid 3',
    f27: 'Lower eyelid 1',
    f28: 'Lower eyelid 2',
    f29: 'Lower eyelid 3',
    f30: 'Eye height',
    f31: 'Eye spacing',
    f32: 'Eye depth',
    f33: 'Eye tilt',
    f34: 'Eye vertical size',
    f35: 'Eye horizontal size',
    f36: 'Inner corner position',
    f37: 'Outer corner height',
    f38: 'Nose tip height',
    f39: 'Nose position',
    f40: 'Nose bridge height',
    f41: 'Mouth height',
    f42: 'Mouth width',
    f43: 'Mouth depth',
    f44: 'Upper lip shape',
    f45: 'Lower lip shape',
    f46: 'Mouth corner shape',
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
