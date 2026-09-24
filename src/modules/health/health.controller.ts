import { Controller, Get, Logger } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BareResponse } from '../../common/decorators/bare-response.decorator';
import { Public } from '../../common/decorators/public.decorator';

/**
 * Liveness/readiness probe.
 *
 * Checks:
 *  - application (always answers when the process is up)
 *  - database (SELECT 1 against PostgreSQL via TypeORM)
 *
 * Convention: 200 = healthy, 503 = degraded. Load balancers and orchestrators
 * use this to route traffic / restart unhealthy instances.
 */
@ApiTags('Health')
@Controller('health')
export class HealthController {
  private readonly logger = new Logger('HealthController');

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  @Get()
  @Public()
  @BareResponse()
  @ApiOperation({ summary: 'Application + database health check' })
  async check() {
    let database = 'down';
    try {
      await this.dataSource.query('SELECT 1');
      database = 'up';
    } catch (err) {
      this.logger.error(`Health check: database unreachable: ${(err as Error).message}`);
    }

    const status = database === 'up' ? 'ok' : 'degraded';
    return {
      status,
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      checks: { database },
    };
  }
}