import React from 'react';
import { Composition, staticFile } from 'remotion';
import { loadFont } from '@remotion/fonts';
import { BrandVideo } from './BrandVideo';
import { totalSeconds } from './timeline';
import type { VideoProps } from './types';
// La arma `npm run sync` a partir de marketing/videos/*/video.json
import catalog from './catalog.json';

const FPS = 60;
for (const [file, weight] of [['Inter-Medium', '500'], ['Inter-SemiBold', '600'], ['Inter-Bold', '700'], ['Inter-ExtraBold', '800']]) {
  loadFont({ family: 'Inter', url: staticFile(`fonts/${file}.otf`), weight });
}

export const RemotionRoot: React.FC = () => (
  <>
    {(catalog as VideoProps[]).map((v) => (
      <Composition
        key={v.name}
        id={v.name}
        component={BrandVideo}
        width={1080}
        height={1920}
        fps={FPS}
        durationInFrames={Math.round(totalSeconds(v.scenes) * FPS)}
        defaultProps={v}
      />
    ))}
  </>
);
