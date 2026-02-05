# Travel Service API

Backend API for the travel planning application.

## Features

- Vehicle data management with CSV-based datasets
- TensorFlow-based vehicle performance predictions
- Range calculations with weight adjustments
- RESTful API endpoints for frontend integration
- Security middleware (helmet, CORS, rate limiting)
- Health check endpoint

## Quick Start

1. Install dependencies:
```bash
npm install
```

2. Set up environment variables:
```bash
cp .env.example .env
# Edit .env with your API keys
```

3. Start the development server:
```bash
npm run dev
```

4. Start in production:
```bash
npm start
```

## API Endpoints

### Vehicle Data
- `GET /api/years?type=cars` - Get available years for vehicle type
- `GET /api/makes?year=2020&type=cars` - Get makes for a specific year
- `GET /api/models?year=2020&make=Toyota&type=cars` - Get models for year/make
- `GET /api/engines?year=2020&make=Toyota&model=Camry&type=cars` - Get engines for specific model

### Vehicle Information
- `POST /api/carInfo` - Get detailed vehicle information and calculations
  ```json
  {
    "year": "2020",
    "make": "Toyota",
    "model": "Camry",
    "engine": "2.5L I4",
    "passengerWeight": 200,
    "type": "cars"
  }
  ```

### Health Check
- `GET /api/health` - Check API status and service health

## Data Structure

The API uses CSV files in the `/data` directory:
- `cars.csv` - Automobile data
- `motorcycles.csv` - Motorcycle data
- `ev.csv` - Electric vehicle data
- `semi.csv` - Semi-truck data
- `rv.csv` - RV data

Each CSV should contain: year, make, model, engine, horsepower, mpg, gasType, gasTankSize, batteryLife

## Environment Variables

- `PORT` - Server port (default: 3001)
- `NODE_ENV` - Environment mode
- `FRONTEND_URL` - CORS allowed origin
- `GOOGLE_MAPS_API_KEY` - Google Maps API key
- `OPENAI_API_KEY` - OpenAI API key

## Development

The server automatically restarts on file changes when using `npm run dev`.

## Security

- Helmet.js for security headers
- CORS configuration
- Rate limiting (100 requests per 15 minutes)
- Input validation and sanitization
