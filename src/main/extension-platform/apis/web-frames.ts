// The frames of a tab as `chrome.webNavigation` numbers them.
import type { WebFrameMain } from 'electron'

export interface FrameFields {
  frameId: number
  parentFrameId: number
  frameType: 'outermost_frame' | 'sub_frame'
  documentLifecycle: 'active'
}

/** The top frame is 0 and has parent -1; every other frame is its node in the frame tree. */
export function frameFields (frame: WebFrameMain): FrameFields {
  const parent = frame.parent
  return {
    frameId: parent === null ? 0 : frame.frameTreeNodeId,
    parentFrameId: parent === null ? -1 : parent.parent === null ? 0 : parent.frameTreeNodeId,
    frameType: parent === null ? 'outermost_frame' : 'sub_frame',
    documentLifecycle: 'active'
  }
}
