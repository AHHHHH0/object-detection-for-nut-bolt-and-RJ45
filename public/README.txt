Photo detector lab

Open Object_Detection_Deployment_Manual.pdf for the illustrated instructions. Extract this entire ZIP into C:\ml-lab. Keep the dataset, training, checkpoints, site and separate folders at that level.

Try the completed combined model on Windows
1. Install Node.js 24.x with npm.
2. Open Command Prompt and type the following lines, pressing Enter after each.
   cd /d C:\ml-lab\site
   npm start
3. Open http://localhost:3000. Select Riders, keep the threshold at 25%, and click Detect objects. Stop the local server with Ctrl+C.

Train the model yourself
In Anaconda Prompt, run these commands in order.
   cd /d C:\ml-lab
   conda create -n detectorlab python=3.12 -y
   conda activate detectorlab
   python -m pip install -r training/cpu.txt
   python -m pip install -r training/requirements.txt
   python training/lab.py check
   python training/lab.py train
   python training/lab.py evaluate --split test
   python training/lab.py export
Use --data group-data/data.yaml when training on a new folder. Use --weights followed by the selected checkpoint when the run name differs from indoor. Reopen the Node server after an export. To evaluate the supplied model without retraining, add --weights checkpoints/example.pt to the evaluate command.

Three independent detectors
From the lab root, type node training/build-three.cjs. Then run cd site-three and npm start. This file set contains independent person, door and stairs models. Select All listed detectors to run each model sequentially. The command preserves an existing site-three folder.

To reproduce the three separate examples from the classroom checkpoint, run the following in the Python training environment.
   python training/fit_one.py person
   python training/fit_one.py door
   python training/fit_one.py stairs
Each run starts from the corresponding learned score filters of the combined YOLO11n checkpoint, retains the box-regression weights, and fine-tunes on the matching single-class labels. Predictions from separate files are filtered within each file. Repeated labels across different files can produce duplicate reports.

To use three group checkpoints, copy them as checkpoints/person.pt, checkpoints/door.pt and checkpoints/stairs.pt. Run the three export commands on page 23 of the manual. This route updates site/models.json and writes the ONNX files into site/public/models. The export requires raw YOLO11 object detection weights and writes a single 320 x 320 float32 input and a raw output of shape [1, 4 + number of classes, 2100].

Add the detector to an existing Node.js or Express website
From the lab root run node training/prepare-embed.cjs site or node training/prepare-embed.cjs site-three. Copy integration/detect into the existing website public folder. Link to /detect/index.html from the existing homepage. The embedded version reads its registry, examples, runtime and models from /detect/. See pages 35-36 of the manual.

Publish the starter
Create your own GitHub repository. Upload the contents of the active site or site-three folder to the repository root. On Vercel, import that repository. Use Other, the repository root, public as the output directory and the default build settings. No environment variables are needed. After Ready, test the production domain and /api/models. The existing-site integration uses that site's own framework and build settings.

Dataset and example results
The classroom subset contains 103 distinct Open Images photographs, divided into 76 training, 12 validation and 15 test photos. The split is local to this exercise. Photos are drawn from the official Open Images validation release and assigned to new splits by different photographers. Subject subcategories of people are mapped to person and near-identical same-class annotations are merged. Small or grouped/depicted objects can be missing from these teaching annotations. Check and improve labels when preparing a group dataset.

The combined checkpoint was trained for 18 epochs using CPU PyTorch 2.7.1 and Ultralytics 8.3.203. On the 15-image test split the measured aggregate mAP50 is 0.314 and mAP50-95 is 0.194. The screenshots report actual browser output on the supplied images. Model scores and repeat-training results can vary with the machine and input. Sample photos and examples are available for the classroom connection test. Replacing the sample photos and evaluating the group dataset are both supported by the starter.

Credits and source
See dataset/photo-credits.csv for each image's title, owner, source URL and license. Open Images lists these photos under CC BY 2.0. The images have been resized and re-encoded. Bounding-box annotations are by Google LLC under CC BY 4.0 and have been converted to YOLO coordinates. Source annotations and image credits: https://storage.googleapis.com/openimages/web/download_v7.html

Ultralytics YOLO11n source: https://github.com/ultralytics/ultralytics/tree/v8.3.203
Base checkpoint: https://huggingface.co/Ultralytics/YOLO11/resolve/main/yolo11n.pt
Ultralytics software and supplied detector weights use AGPL-3.0. The lab code is provided under the accompanying AGPL-3.0 license. ONNX Runtime Web 1.22.0 is from Microsoft under the MIT license. Its runtime files, license and third-party notices are in site/public/vendor. Website sample photo credits are also available from the footer of the demo.

Three separate one-class data downloads
Place the three extracted datasets inside sources/person, sources/door and sources/stairs. Run python training/merge_single.py sources merged-data. For different labels, add --names followed by the three corresponding folder names in the desired class order. The helper remaps the first field of each YOLO row and combines exact duplicate photos within a split. Review partially annotated scenes before training. See page 37 of the manual.
