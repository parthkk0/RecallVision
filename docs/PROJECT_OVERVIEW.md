# RecallVision — MCA Capstone Project Overview

## Problem statement
People accumulate large personal photo collections. Finding one specific photograph by remembering its visual content can be difficult when filenames, dates, and manually assigned labels are unknown.

## Proposed solution
RecallVision is a web application that stores a user's photographs and provides conventional organization features. Its planned AI extension uses image/text embeddings to retrieve photographs from natural-language descriptions.

## Semester 1 scope
- Account registration and login
- Private user photo library
- Cloud image upload
- Albums and manual tags
- Metadata search
- Edit and delete operations
- Responsive web interface

## Semester 2 scope
- Pretrained CLIP image embeddings
- Text embedding generation
- Similarity ranking
- Natural-language visual retrieval
- Evaluation using a manually labelled test set

## Suggested evaluation
Create a test set of at least 50–100 images and 10–20 search queries. Manually mark relevant images for each query. Report Precision@5 and Recall@5. Discuss failure cases such as counting, small objects, and ambiguous descriptions.

## Team split
Member 1: React interface, authentication screens, gallery, upload UI, integration testing.
Member 2: Express APIs, MongoDB models, Cloudinary integration, Python service, AI evaluation.
Both members should understand the complete architecture and demonstrate the full workflow.
