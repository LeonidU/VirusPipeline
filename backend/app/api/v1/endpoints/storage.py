# backend/app/api/v1/endpoints/storage.py
"""
Storage browsing endpoints for MinIO integration.
Allows listing folders and fetching Vera pipeline results.
"""

import logging
from typing import List, Optional
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel
from minio import Minio
from minio.error import S3Error

from app.core.config import settings

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/storage", tags=["storage"])


# ============================================================
# Response Models
# ============================================================

class FolderInfo(BaseModel):
    """Information about a folder in MinIO"""
    name: str
    path: str
    has_report: bool = False
    has_lca: bool = False
    size: Optional[int] = None
    last_modified: Optional[str] = None


class FolderListResponse(BaseModel):
    """Response containing list of folders"""
    bucket: str
    folders: List[FolderInfo]
    total: int


class FileContentResponse(BaseModel):
    """Response containing file content"""
    path: str
    content: str
    size: int


class VeraResultsResponse(BaseModel):
    """Response containing both Vera pipeline result files"""
    folder: str
    report_content: Optional[str] = None
    lca_content: Optional[str] = None
    report_path: Optional[str] = None
    lca_path: Optional[str] = None
    error: Optional[str] = None


# ============================================================
# MinIO Client Helper
# ============================================================

def get_minio_client() -> Minio:
    """Get MinIO client instance"""
    return Minio(
        endpoint=settings.MINIO_ENDPOINT,
        access_key=settings.MINIO_ACCESS_KEY,
        secret_key=settings.MINIO_SECRET_KEY,
        secure=settings.MINIO_SECURE
    )


# ============================================================
# Endpoints
# ============================================================

@router.get("/buckets")
async def list_buckets():
    """List all available buckets"""
    try:
        client = get_minio_client()
        buckets = client.list_buckets()
        return {
            "buckets": [{"name": b.name, "creation_date": str(b.creation_date)} for b in buckets]
        }
    except S3Error as e:
        logger.error(f"Error listing buckets: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to list buckets: {str(e)}")


@router.get("/folders/{bucket}", response_model=FolderListResponse)
async def list_folders(
    bucket: str,
    prefix: str = Query("", description="Prefix to filter folders")
):
    """
    List folders in a bucket that contain Vera pipeline results.
    Looks for folders containing sample1_report and sample1_lca.tsv files.
    """
    try:
        client = get_minio_client()
        
        # Check if bucket exists
        if not client.bucket_exists(bucket):
            raise HTTPException(status_code=404, detail=f"Bucket '{bucket}' not found")
        
        # List all objects to find unique folder prefixes
        objects = client.list_objects(bucket, prefix=prefix, recursive=True)
        
        # Track folders and their contents
        folder_contents = {}
        
        for obj in objects:
            # Extract folder name from object path
            parts = obj.object_name.split('/')
            if len(parts) >= 2:
                folder_name = parts[0]
                file_name = '/'.join(parts[1:])
                
                if folder_name not in folder_contents:
                    folder_contents[folder_name] = {
                        'files': [],
                        'has_report': False,
                        'has_lca': False,
                        'last_modified': None,
                        'size': 0
                    }
                
                folder_contents[folder_name]['files'].append(file_name)
                folder_contents[folder_name]['size'] += obj.size or 0
                
                # Check for Vera result files
                if file_name == 'sample1_report' or file_name.endswith('_report'):
                    folder_contents[folder_name]['has_report'] = True
                if file_name == 'sample1_lca.tsv' or file_name.endswith('_lca.tsv'):
                    folder_contents[folder_name]['has_lca'] = True
                
                if obj.last_modified:
                    folder_contents[folder_name]['last_modified'] = str(obj.last_modified)
        
        # Build response - only include folders with at least report file
        folders = []
        for folder_name, info in sorted(folder_contents.items()):
            if info['has_report'] or info['has_lca']:
                folders.append(FolderInfo(
                    name=folder_name,
                    path=f"{bucket}/{folder_name}",
                    has_report=info['has_report'],
                    has_lca=info['has_lca'],
                    size=info['size'],
                    last_modified=info['last_modified']
                ))
        
        return FolderListResponse(
            bucket=bucket,
            folders=folders,
            total=len(folders)
        )
        
    except HTTPException:
        raise
    except S3Error as e:
        logger.error(f"Error listing folders: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to list folders: {str(e)}")
    except Exception as e:
        logger.error(f"Unexpected error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/vera-results/{bucket}/{folder}", response_model=VeraResultsResponse)
async def get_vera_results(
    bucket: str,
    folder: str
):
    """
    Get Vera pipeline results from a specific folder.
    Fetches both sample1_report and sample1_lca.tsv files.
    """
    try:
        client = get_minio_client()
        
        # Check if bucket exists
        if not client.bucket_exists(bucket):
            raise HTTPException(status_code=404, detail=f"Bucket '{bucket}' not found")
        
        report_content = None
        lca_content = None
        report_path = f"{folder}/sample1_report"
        lca_path = f"{folder}/sample1_lca.tsv"
        
        # Try to fetch report file
        try:
            response = client.get_object(bucket, report_path)
            report_content = response.read().decode('utf-8')
            response.close()
            response.release_conn()
            logger.info(f"Fetched report: {bucket}/{report_path}")
        except S3Error as e:
            if e.code == 'NoSuchKey':
                logger.warning(f"Report file not found: {bucket}/{report_path}")
                report_path = None
            else:
                raise
        
        # Try to fetch LCA file
        try:
            response = client.get_object(bucket, lca_path)
            lca_content = response.read().decode('utf-8')
            response.close()
            response.release_conn()
            logger.info(f"Fetched LCA: {bucket}/{lca_path}")
        except S3Error as e:
            if e.code == 'NoSuchKey':
                logger.warning(f"LCA file not found: {bucket}/{lca_path}")
                lca_path = None
            else:
                raise
        
        if not report_content and not lca_content:
            raise HTTPException(
                status_code=404, 
                detail=f"No Vera results found in folder '{folder}'"
            )
        
        return VeraResultsResponse(
            folder=folder,
            report_content=report_content,
            lca_content=lca_content,
            report_path=report_path,
            lca_path=lca_path
        )
        
    except HTTPException:
        raise
    except S3Error as e:
        logger.error(f"Error fetching Vera results: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to fetch results: {str(e)}")
    except Exception as e:
        logger.error(f"Unexpected error: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/file/{bucket}/{path:path}")
async def get_file_content(
    bucket: str,
    path: str
):
    """
    Get content of a specific file from MinIO.
    """
    try:
        client = get_minio_client()
        
        if not client.bucket_exists(bucket):
            raise HTTPException(status_code=404, detail=f"Bucket '{bucket}' not found")
        
        response = client.get_object(bucket, path)
        content = response.read().decode('utf-8')
        size = len(content)
        response.close()
        response.release_conn()
        
        return FileContentResponse(
            path=f"{bucket}/{path}",
            content=content,
            size=size
        )
        
    except S3Error as e:
        if e.code == 'NoSuchKey':
            raise HTTPException(status_code=404, detail=f"File not found: {bucket}/{path}")
        logger.error(f"Error fetching file: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to fetch file: {str(e)}")
    except Exception as e:
        logger.error(f"Unexpected error: {e}")
        raise HTTPException(status_code=500, detail=str(e))
