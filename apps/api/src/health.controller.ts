import { Controller, Get } from '@nestjs/common';
import { getEngineInfo } from '@rpg/engine';

@Controller('health')
export class HealthController {
  @Get()
  getHealth() {
    return { status: 'ok', engine: getEngineInfo() };
  }
}
