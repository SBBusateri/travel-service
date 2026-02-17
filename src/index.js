import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import tf from '@tensorflow/tfjs-node';
import VehicleDataService from './services/VehicleDataService.js';
import CarRangeModel from './models/CarRangeModel.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;

// Security middleware
app.use(helmet());
app.use(cors({
  origin: [
    process.env.FRONTEND_URL,
    'http://localhost:5173',
    'http://localhost:8080'
  ].filter(Boolean),
  credentials: true
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100 // limit each IP to 100 requests per windowMs
});
app.use(limiter);

// Logging
app.use(morgan('combined'));

// Body parsing
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Initialize services
let carModel;
let rangeModel;

async function initializeServices() {
  try {
    // Load vehicle data
    await VehicleDataService.initialize();

    // Initialize range model
    rangeModel = new CarRangeModel();
    const trainingData = [
      { weight: 0, actualMpgReduction: 0 },
      { weight: 100, actualMpgReduction: 0.5 },
      { weight: 200, actualMpgReduction: 1.0 },
      { weight: 300, actualMpgReduction: 1.5 },
      { weight: 400, actualMpgReduction: 2.0 }
    ];
    rangeModel.train(trainingData, 100);
    console.log('Range model trained');

    // Create and train TensorFlow model
    await createTensorFlowModel();
    
    console.log('All services initialized successfully');
  } catch (error) {
    console.error('Error initializing services:', error);
  }
}

async function createTensorFlowModel() {
  const vehicleData = VehicleDataService.getAllVehicles('cars');
  
  const model = tf.sequential();
  model.add(tf.layers.dense({ units: 10, inputShape: [4], activation: 'relu' }));
  model.add(tf.layers.dense({ units: 3, activation: 'linear' }));
  model.compile({ optimizer: 'adam', loss: 'meanSquaredError' });

  // Prepare training data
  const inputs = vehicleData.map(d => [
    d.year - 1980,
    hashString(d.make),
    hashString(d.model),
    hashString(d.engine || ""),
  ]);
  const outputs = vehicleData.map(d => [d.horsepower, d.mpg, d.gasTankSize || 0]);
  
  const xs = tf.tensor2d(inputs);
  const ys = tf.tensor2d(outputs);
  
  await model.fit(xs, ys, { epochs: 50, shuffle: true });
  
  carModel = model;
  console.log('TensorFlow model trained for cars');
  
  // Clean up tensors
  xs.dispose();
  ys.dispose();
}

function hashString(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
  }
  return hash % 100 / 100;
}

// API Routes

// Vehicle dropdown endpoints
app.get('/api/years', (req, res) => {
  try {
    const { type = 'cars' } = req.query;
    const years = VehicleDataService.getYears(type);
    res.json(years);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch years' });
  }
});

// Google Places API (New) proxy endpoints
app.get('/api/places/autocomplete', async (req, res) => {
  try {
    const { input, sessionToken } = req.query;
    if (!input || typeof input !== 'string') {
      return res.status(400).json({ error: 'input query param is required' });
    }

    if (!process.env.GOOGLE_MAPS_API_KEY) {
      return res.status(500).json({ error: 'Google Maps API key not configured' });
    }

    const requestBody = {
      input,
      languageCode: 'en',
      regionCode: 'US',
      includedPrimaryTypes: ['street_address', 'premise', 'route', 'locality', 'postal_code']
    };

    if (sessionToken && typeof sessionToken === 'string') {
      requestBody.sessionToken = sessionToken;
    }

    const response = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': process.env.GOOGLE_MAPS_API_KEY,
        'X-Goog-FieldMask': 'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text'
      },
      body: JSON.stringify(requestBody)
    });

    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({ error: 'Places autocomplete failed', details: data });
    }

    const suggestions = (data.suggestions || [])
      .map((s) => s?.placePrediction)
      .filter(Boolean)
      .map((p) => ({
        placeId: p.placeId,
        description: p.text?.text || ''
      }));

    res.json({ suggestions });
  } catch (error) {
    console.error('Error in /api/places/autocomplete:', error);
    res.status(500).json({ error: 'Failed to autocomplete places' });
  }
});

app.get('/api/places/details', async (req, res) => {
  try {
    const { placeId, sessionToken } = req.query;
    if (!placeId || typeof placeId !== 'string') {
      return res.status(400).json({ error: 'placeId query param is required' });
    }

    if (!process.env.GOOGLE_MAPS_API_KEY) {
      return res.status(500).json({ error: 'Google Maps API key not configured' });
    }

    const url = new URL(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`);
    if (sessionToken && typeof sessionToken === 'string') {
      url.searchParams.set('sessionToken', sessionToken);
    }

    const response = await fetch(url, {
      headers: {
        'X-Goog-Api-Key': process.env.GOOGLE_MAPS_API_KEY,
        'X-Goog-FieldMask': 'id,formattedAddress,displayName,location'
      }
    });

    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({ error: 'Places details failed', details: data });
    }

    if (!data.location) {
      return res.status(500).json({ error: 'Place location unavailable' });
    }

    res.json({
      placeId: data.id,
      address: data.formattedAddress || data.displayName?.text || '',
      location: data.location
    });
  } catch (error) {
    console.error('Error in /api/places/details:', error);
    res.status(500).json({ error: 'Failed to fetch place details' });
  }
});

app.get('/api/makes', (req, res) => {
  try {
    const { year, type = 'cars' } = req.query;
    if (!year) {
      return res.status(400).json({ error: 'Year parameter is required' });
    }
    const makes = VehicleDataService.getMakes(year, type);
    res.json(makes);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch makes' });
  }
});

app.get('/api/models', (req, res) => {
  try {
    const { year, make, type = 'cars' } = req.query;
    if (!year || !make) {
      return res.status(400).json({ error: 'Year and make parameters are required' });
    }
    const models = VehicleDataService.getModels(year, make, type);
    res.json(models);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch models' });
  }
});

app.get('/api/engines', (req, res) => {
  try {
    const { year, make, model, type = 'cars' } = req.query;
    if (!year || !make || !model) {
      return res.status(400).json({ error: 'Year, make, and model parameters are required' });
    }
    const engines = VehicleDataService.getEngines(year, make, model, type);
    res.json(engines);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch engines' });
  }
});

app.post('/api/carInfo', async (req, res) => {
  try {
    const { year, make, model, engine, passengerWeight = 0, type = 'cars' } = req.body;
    
    if (!year || !make || !model) {
      return res.status(400).json({ error: 'Year, make, and model are required' });
    }

    // Get vehicle data
    const car = VehicleDataService.getVehicleInfo(year, make, model, engine, type);
    if (!car) {
      return res.status(404).json({ error: 'Vehicle not found' });
    }

    // Get available engines for this model
    const engines = VehicleDataService.getEngines(year, make, model, type);

    // Use TensorFlow model for predictions
    let horsepower, mpg, gasTankSize;
    
    if (carModel) {
      const input = tf.tensor2d([[year - 1980, hashString(make), hashString(model), engine ? hashString(engine) : 0]]);
      const prediction = carModel.predict(input).dataSync();
      [horsepower, mpg, gasTankSize] = prediction;
      input.dispose();
      prediction.dispose(); // Dispose prediction tensor
    } else {
      // Fallback to actual data if model is not available
      horsepower = car.horsepower;
      mpg = car.mpg;
      gasTankSize = car.gasTankSize;
    }

    // Calculate ranges
    const baseRange = Math.round(gasTankSize * mpg);
    const adjustedRange = rangeModel ? rangeModel.getRange(mpg, gasTankSize, passengerWeight) : baseRange;

    res.json({
      engines,
      horsepower: Math.round(horsepower),
      mpg: Math.round(mpg),
      gasType: car.gasType || (engine === "2.5L Hybrid" ? "Regular (Hybrid)" : "Regular"),
      gasTankSize: Math.round(gasTankSize),
      batteryLife: car.batteryLife || (engine === "2.5L Hybrid" ? "1.6 kWh" : null),
      baseRange,
      adjustedRange,
      passengerWeight
    });
  } catch (error) {
    console.error('Error in /api/carInfo:', error);
    res.status(500).json({ error: 'Failed to calculate vehicle info' });
  }
});

// Route calculation endpoint
app.post('/api/calculate-route', async (req, res) => {
  try {
    const { startLocation, endLocation, adjustedRange } = req.body;
    
    if (!startLocation || !endLocation || !adjustedRange) {
      return res.status(400).json({ error: 'Missing required parameters' });
    }

    if (!process.env.GOOGLE_MAPS_API_KEY) {
      return res.status(500).json({ error: 'Google Maps API key not configured' });
    }

    const googleMapsUrl = `https://maps.googleapis.com/maps/api/directions/json?origin=${encodeURIComponent(startLocation)}&destination=${encodeURIComponent(endLocation)}&key=${process.env.GOOGLE_MAPS_API_KEY}`;

    const response = await fetch(googleMapsUrl);
    const data = await response.json();

    if (data.status !== 'OK') {
      return res.status(400).json({ error: 'Failed to calculate route', details: data.status });
    }

    const route = data.routes[0];
    const leg = route.legs[0];
    const distance = leg.distance.text;
    const duration = leg.duration.text;
    const distanceMeters = leg.distance.value;
    const distanceMiles = distanceMeters * 0.000621371;

    res.json({
      distance,
      duration,
      distanceMeters,
      distanceMiles: Math.round(distanceMiles * 10) / 10,
      route: route
    });
  } catch (error) {
    console.error('Error calculating route:', error);
    res.status(500).json({ error: 'Failed to calculate route' });
  }
});

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    timestamp: new Date().toISOString(),
    services: {
      vehicleData: VehicleDataService.dataLoaded,
      tensorFlowModel: !!carModel,
      rangeModel: !!rangeModel
    }
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Something went wrong!' });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Start server
async function startServer() {
  await initializeServices();
  
  app.listen(PORT, () => {
    console.log(`🚀 Travel service API running on http://localhost:${PORT}`);
    console.log(`📊 Health check: http://localhost:${PORT}/api/health`);
    console.log(`🌍 Environment: ${process.env.NODE_ENV || 'development'}`);
  });
}

startServer().catch(console.error);

export default app;
