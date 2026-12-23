// Build-time entry for the lazy local decoder. See README for reproducible bundling.
import Reader from '@zxing/library/esm/core/oned/MultiFormatUPCEANReader.js';
import RGB from '@zxing/library/esm/core/RGBLuminanceSource.js';
import Bitmap from '@zxing/library/esm/core/BinaryBitmap.js';
import Binarizer from '@zxing/library/esm/core/common/HybridBinarizer.js';
import Format from '@zxing/library/esm/core/BarcodeFormat.js';

const reader = new Reader();
export function decode({data,width,height}) {
  const gray = new Uint8ClampedArray(width*height);
  for(let i=0,j=0; i<gray.length; i++,j+=4) gray[i]=(data[j]+2*data[j+1]+data[j+2])>>2;
  try {
    const result=reader.decode(new Bitmap(new Binarizer(new RGB(gray,width,height))));
    return {rawValue:result.getText(),format:Format[result.getBarcodeFormat()].toLowerCase()};
  } catch { return null; }
}
