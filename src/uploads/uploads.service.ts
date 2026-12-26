import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'crypto';
import { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { PresignUploadDto } from './dto/upload.dto';

/**
 * S3-compatible uploads via presigned URLs: the client uploads bytes
 * straight to object storage, the API only signs. Works with AWS S3,
 * DigitalOcean Spaces, MinIO, etc. — endpoint/bucket/keys come from env.
 */
@Injectable()
export class UploadsService {
  constructor(private readonly config: ConfigService) {}

  async presign(user: AuthenticatedUser, dto: PresignUploadDto) {
    const bucket = this.config.get<string>('S3_BUCKET');
    const accessKey = this.config.get<string>('S3_ACCESS_KEY');
    if (!bucket || !accessKey || accessKey.includes('dummy')) {
      throw new ServiceUnavailableException(
        'Object storage is not configured (set S3_* env vars)',
      );
    }
    const client = new S3Client({
      region: this.config.get<string>('S3_REGION', 'us-east-1'),
      endpoint: this.config.get<string>('S3_ENDPOINT') || undefined,
      credentials: {
        accessKeyId: accessKey,
        secretAccessKey: this.config.get<string>('S3_SECRET_KEY', ''),
      },
      forcePathStyle: true,
    });
    const safeName = dto.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const key = `uploads/${user.id}/${randomUUID()}-${safeName}`;
    const uploadUrl = await getSignedUrl(
      client,
      new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: dto.contentType }),
      { expiresIn: 300 },
    );
    return { uploadUrl, key, expiresInSeconds: 300 };
  }
}
