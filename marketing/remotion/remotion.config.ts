import { Config } from '@remotion/cli/config';

// Calidad alta: cuadros en PNG (sin pérdida) y H.264 con CRF bajo.
Config.setVideoImageFormat('png');
Config.setCodec('h264');
Config.setCrf(16);
Config.setPixelFormat('yuv420p');
Config.setConcurrency(null);
