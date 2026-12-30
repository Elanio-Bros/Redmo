import { MetadataResult, SearchRequest } from '@/services/metadata/types';
import { MetadataService } from '@/services/metadata/service';
import { getAPIBaseUrl } from '@/services/environment';
import { fetchWithAuth } from '@/utils/fetch';
import { isSelfHostedServerConfigured } from '@/utils/supabase';

interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  timestamp: string;
  responseTime?: number;
}

const directMetadataService = new MetadataService();

export const searchMetadata = async (request: SearchRequest): Promise<MetadataResult[]> => {
  if (!isSelfHostedServerConfigured()) {
    return directMetadataService.search(request);
  }

  try {
    const response = await fetchWithAuth(`${getAPIBaseUrl()}/metadata/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(request),
    });

    const result: ApiResponse<MetadataResult[]> = await response.json();

    if (!result.success) {
      throw new Error(result.error || 'Search failed');
    }

    return result.data || [];
  } catch {
    return directMetadataService.search(request);
  }
};
